import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { User } from '../../db/schema.js';
import { NotAllowedError, type roleFor } from '../permissions/index.js';
import type { PsdLibrary } from '../psd-library/index.js';
import type { PsdAsset } from '../psd-library/tables.js';
import { listProjects, listTasks, removeLink, UUID, type CallProblem } from './client.js';
import type { PlaneConnection } from './connection.js';
import { PRIVATE_NAME, type LinkNames } from './link-names.js';
import type { LinkTarget, PlaneLink, PlaneLinks } from './links.js';
import type { PlaneModuleOptions } from './index.js';
import type { PlaneWork } from './work.js';
import { inUse, isCancelled } from './work-tasks.js';

type Options = Pick<PlaneModuleOptions, 'requireUser' | 'requireFile' | 'files'> & {
  connection: PlaneConnection;
  links: PlaneLinks;
  names: LinkNames;
  library: PsdLibrary;
  work: PlaneWork;
  roleFor: typeof roleFor;
};

const CODE = /^[a-z0-9]{6}$/;
const taskFields = {
  taskId: z.string().regex(UUID),
  taskKey: z.string(),
  taskName: z.string(),
};
const sceneSchema = z.object({ ...taskFields, nodeId: z.string().min(1), name: z.string() });
const psdSchema = z.object(taskFields);
const VERSION = z.number().int().positive();
const changeSchema = z.object({
  ...{ fromVersion: VERSION, toVersion: VERSION },
  note: z.string().trim().max(2000).default(''),
  /** Positions in the list of changes between these versions. */
  chosen: z.array(z.number().int().nonnegative()),
});
const replacedSchema = z.object({ version: VERSION });

const UNCONFIRMED = 'Plane has not confirmed this link. Link it again or remove it.';
const NOT_TAKEN = 'Nobody works on this task in Plane.';
const NOT_FOUND = 'Plane does not have this, or you cannot see it.';

/** None of them is 401: the web app takes every 401 as "signed out". */
function refusal(
  problem: CallProblem | 'unconfirmed',
  userName: string,
): [status: number, message: string] {
  const messages: Record<typeof problem, [number, string]> = {
    invalid_key: [
      400,
      'Plane does not accept the key of Layerly any more. Ask an admin to connect Plane again.',
    ],
    invalid_request: [400, 'Plane did not accept this request.'],
    user_unknown: [
      403,
      `Plane has no member with the name “${userName}”. Your name in Plane must be the same as in Layerly, and you must be a member of the workspace.`,
    ],
    user_ambiguous: [
      403,
      `More than one person in Plane has the name “${userName}”, so Plane does not know who you are. Ask your Plane admin.`,
    ],
    not_allowed: [403, 'You do not have the right to do this in Plane.'],
    not_found: [404, NOT_FOUND],
    plane_busy: [429, 'Plane is busy. Try again in a minute.'],
    unsupported: [409, 'This Plane is too old for that. Ask an admin to update it.'],
    no_answer: [502, 'Plane did not answer. Try again in a moment.'],
    unconfirmed: [502, UNCONFIRMED],
  };
  return messages[problem];
}

const refuse = (reply: FastifyReply, status: number, error: string, message?: string) =>
  reply.code(status).send({ error, ...(message && { message }) });

/** A link as the browser sees it. */
const present = (link: PlaneLink) => ({
  code: link.code,
  nodeId: link.nodeId,
  isConfirmed: link.planeLinkId !== null,
  key: link.taskKey,
  name: link.taskName,
  url: link.taskUrl,
});

export function registerPlaneLinkRoutes(
  app: FastifyInstance,
  { connection, links, names, files, library, work, roleFor, requireUser, requireFile }: Options,
): void {
  const fail = (reply: FastifyReply, problem: CallProblem | 'unconfirmed', user: User) => {
    const [status, message] = refusal(problem, user.name);
    return refuse(reply, status, problem, message);
  };
  /** Answers the request itself and returns nothing when Plane is not connected. */
  const requirePlane = async (reply: FastifyReply) => {
    const current = await connection.current();
    if (!current) await refuse(reply, 409, 'plane_off', 'Plane is not connected.');
    return current;
  };
  const requirePsd = async (request: FastifyRequest, reply: FastifyReply) => {
    const { psdId } = request.params as { psdId: string };
    const asset = UUID.test(psdId) ? await library.get(psdId) : undefined;
    if (!asset) await refuse(reply, 404, 'not_found');
    return asset;
  };

  /** The link of a code. There is none for this person when its file is private. */
  const findFor = async (user: User, code: string) => {
    const found = CODE.test(code) ? await links.find(code) : undefined;
    return found?.fileId && !(await files.getFor(user, found.fileId)) ? undefined : found;
  };

  app.get('/api/plane/projects', async (request, reply) => {
    const user = await requireUser(request, reply);
    const current = user && (await requirePlane(reply));
    if (!current) return reply;
    const answer = await listProjects({ ...current, userName: user.name });
    return 'problem' in answer ? fail(reply, answer.problem, user) : answer;
  });
  app.get<{ Params: { projectId: string }; Querystring: { search?: unknown } }>(
    '/api/plane/projects/:projectId/tasks',
    async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      const { projectId } = request.params;
      // It goes into the path of the call.
      if (!UUID.test(projectId)) return refuse(reply, 404, 'not_found', NOT_FOUND);
      const current = await requirePlane(reply);
      if (!current) return reply;
      const { search } = request.query;
      const answer = await listTasks(
        { ...current, userName: user.name },
        projectId,
        typeof search === 'string' ? search : '',
      );
      return 'problem' in answer ? fail(reply, answer.problem, user) : answer;
    },
  );

  const list = async (target: { fileId: string } | { psdId: string }) => {
    const current = await connection.current();
    if (!current) return { isConnected: false, links: [] };
    const found = await links.of(target, current.workspaceId);
    return { isConnected: true, links: found.map(present) };
  };

  const link = async (
    request: FastifyRequest,
    reply: FastifyReply,
    user: User,
    target: LinkTarget,
    task: z.infer<typeof psdSchema>,
    name: string,
  ) => {
    const current = await requirePlane(reply);
    if (!current) return reply;
    const { taskId, taskKey, taskName } = task;
    const kept = await links.keep(target, { taskId, taskKey, taskName }, current.workspaceId);
    if (kept.link.planeLinkId) return present(kept.link);
    const plane = { ...current, userName: user.name };
    const result = await links.confirm(plane, kept.link, name, request);
    if (result === 'removed')
      return refuse(reply, 409, 'link_removed', 'Somebody removed this link meanwhile.');
    if ('link' in result) return present(result.link);
    const { problem, isAfterLoss } = result;
    if (problem === 'no_answer' || problem === 'unconfirmed')
      return fail(reply, 'unconfirmed', user);
    // Only who made the row knows that Plane got nothing before.
    if (kept.isNew && !isAfterLoss) await links.deleteUnconfirmed(kept.link.code);
    return fail(reply, problem, user);
  };

  app.get<{ Params: { fileId: string } }>(
    '/api/files/:fileId/plane-links',
    async (request, reply) => {
      const file = await requireFile(request, reply);
      return file ? list({ fileId: file.id }) : reply;
    },
  );
  app.post('/api/files/:fileId/plane-links', async (request, reply) => {
    const user = await requireUser(request, reply);
    const file = user && (await requireFile(request, reply));
    if (!file) return reply;
    const body = sceneSchema.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'invalid_request');
    const { nodeId } = body.data;
    const name = file.isPrivate ? PRIVATE_NAME : body.data.name;
    const answer = await link(request, reply, user, { fileId: file.id, nodeId }, body.data, name);
    // It may have become private or public while Plane was asked.
    const now = await files.get(file.id);
    if (now && now.isPrivate !== file.isPrivate) names.renew(file.id, user.name, request);
    return answer;
  });
  /** What Plane said last about each task goes with its link. Plane is not asked here. */
  const listOfPsd = async ({ id }: PsdAsset, user: User) => {
    const current = await connection.current();
    if (!current) return { isConnected: false, links: [] };
    const found = await links.of({ psdId: id }, current.workspaceId);
    const known = await work.of(found, user);
    return {
      isConnected: true,
      links: found.map((each) => ({ ...present(each), work: known.get(each.code) ?? null })),
    };
  };
  app.get('/api/psds/:psdId/plane-links', async (request, reply) => {
    const user = await requireUser(request, reply);
    const asset = user && (await requirePsd(request, reply));
    return asset ? listOfPsd(asset, user) : reply;
  });
  /** Takes as long as Plane does, so no page waits for it. */
  app.post('/api/psds/:psdId/plane-links/refresh', async (request, reply) => {
    const user = await requireUser(request, reply);
    const asset = user && (await requirePsd(request, reply));
    if (!asset) return reply;
    await work.refresh(asset, user);
    return listOfPsd(asset, user);
  });
  app.post('/api/psds/:psdId/plane-links', async (request, reply) => {
    const user = await requireUser(request, reply);
    const asset = user && (await requirePsd(request, reply));
    if (!asset) return reply;
    const body = psdSchema.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'invalid_request');
    return link(request, reply, user, { psdId: asset.id }, body.data, asset.name);
  });

  app.delete<{ Params: { code: string } }>('/api/plane-links/:code', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { code } = request.params;
    const found = await findFor(user, code);
    if (!found) return refuse(reply, 404, 'not_found', 'This link does not exist any more.');
    const current = await requirePlane(reply);
    if (!current) return reply;
    // Plane would say 404 for it, and a good link would be forgotten.
    if (found.workspaceId !== current.workspaceId)
      return refuse(
        reply,
        409,
        'other_workspace',
        'This link belongs to another workspace of Plane.',
      );
    const plane = { ...current, userName: user.name };
    let linkId = found.planeLinkId;
    if (!linkId) {
      // Sending the same link again is the way to learn its ID.
      const result = await links.confirm(plane, found, 'Untitled', request);
      if (result === 'removed') return { ok: true };
      if ('link' in result) linkId = result.link.planeLinkId;
      else if (result.problem !== 'not_found') return fail(reply, result.problem, user);
    }
    const left = linkId ? await removeLink(plane, linkId) : undefined;
    if (left) return fail(reply, left.problem, user);
    await links.delete(code);
    return { ok: true };
  });

  // ---- What changed since somebody took the PSD for a task

  /** The link of a PSD, if somebody works with that PSD for its task. */
  const requireTaken = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const { code } = request.params as { code: string };
    const found = await findFor(user, code);
    const asset = found?.psdId ? await library.get(found.psdId) : undefined;
    const role = asset && roleFor(user, { id: asset.projectId });
    if (!found || !asset || !role) {
      await refuse(reply, 404, 'not_found', 'This link does not exist any more.');
      return undefined;
    }
    if (inUse(found) !== undefined) return { user, link: found, asset, role };
    await refuse(reply, 409, 'not_taken', NOT_TAKEN);
    return undefined;
  };
  const changesOf = async (
    reply: FastifyReply,
    asset: PsdAsset,
    found: PlaneLink,
    from?: number,
  ) => {
    if (asset.status === 'ready' || asset.status === 'failed')
      return work.compare(asset, found, from);
    await refuse(
      reply,
      409,
      'not_ready',
      'This version is still being read. Try again in a moment.',
    );
    return undefined;
  };

  app.get<{ Querystring: { from?: unknown } }>(
    '/api/plane-links/:code/changes',
    async (request, reply) => {
      const access = await requireTaken(request, reply);
      if (!access) return reply;
      const from = VERSION.safeParse(Number(request.query.from)).data;
      return (await changesOf(reply, access.asset, access.link, from)) ?? reply;
    },
  );
  app.post('/api/plane-links/:code/changes', async (request, reply) => {
    const access = await requireTaken(request, reply);
    if (!access) return reply;
    const { user, link: found, asset, role } = access;
    if (role !== 'editor') throw new NotAllowedError('writeLibrary');
    if (isCancelled(found)) return refuse(reply, 409, 'not_taken', NOT_TAKEN);
    const body = changeSchema.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'invalid_request');
    const { fromVersion, toVersion, note } = body.data;
    if (toVersion !== asset.version || fromVersion !== inUse(found) || fromVersion >= toVersion)
      return refuse(reply, 409, 'changed', 'This changed in the meantime. Look at it again.');
    const current = await requirePlane(reply);
    if (!current) return reply;
    if (found.workspaceId !== current.workspaceId || !found.planeLinkId)
      return fail(reply, 'unconfirmed', user);
    const comparison = await changesOf(reply, asset, found);
    if (!comparison) return reply;
    const chosen = new Set(body.data.chosen);
    const changes = comparison.changes.filter((_change, at) => chosen.has(at));
    if (changes.length < chosen.size) return refuse(reply, 400, 'invalid_request');
    if (changes.length === 0 && !note)
      return refuse(reply, 400, 'nothing_to_send', 'Write what the developer should know.');
    const plane = { ...current, userName: user.name };
    const address = links.addressOf(found.code, request);
    const answer = await work.send(plane, asset, found, comparison, changes, note, address);
    return 'problem' in answer
      ? fail(reply, answer.problem, user)
      : { told: answer.mentioned.map(({ name }) => name) };
  });
  app.post('/api/plane-links/:code/replaced', async (request, reply) => {
    const access = await requireTaken(request, reply);
    if (!access) return reply;
    const { user, link: found, asset } = access;
    const body = replacedSchema.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'invalid_request');
    const { version } = body.data;
    if (!(await library.versions.find(asset.id, version)))
      return refuse(reply, 404, 'not_found', 'This version is not there any more.');
    await work.replace(asset, found, version, user.id);
    return { ok: true };
  });

  app.get<{ Params: { code: string } }>('/api/short-links/:code', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { code } = request.params;
    const found = await findFor(user, code);
    if (!found) return refuse(reply, 404, 'not_found');
    if (!found.psdId) return { fileId: found.fileId, nodeId: found.nodeId };
    if (!(await library.get(found.psdId))) return refuse(reply, 410, 'deleted');
    // A comment may be older than the link that counts for its task by now.
    const [counting] = await work.groupOf(found);
    return { psdId: found.psdId, code: counting!.code };
  });
}
