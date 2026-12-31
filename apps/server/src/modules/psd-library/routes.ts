import type { WebSocket } from '@fastify/websocket';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { MANIFEST_VERSION, safeFileName, TEXTS_VERSION } from '@design-studio/psd-io';
import type { User } from '../../db/schema.js';
import { sendObject } from '../../storage/index.js';
import { isBlobHash, type BlobKind, type BlobStore } from '../blobs/index.js';
import { assertMay, NotAllowedError, type Role, type roleFor } from '../permissions/index.js';
import type { Project, ProjectService } from '../projects/index.js';
import { ProcessingError } from './run-worker.js';
import { registerReviewRoutes } from './review-routes.js';
import { cleanName, type FolderSummary, type PsdLibrary } from './service.js';
import type { PsdAsset, PsdVersion } from './tables.js';
import type { Editor, LinkReport, Person } from './team.js';
import { ChangedMeanwhileError, MissingContentError } from './versions.js';

export type PsdRouteOptions = {
  library: PsdLibrary;
  projects: ProjectService;
  blobs: BlobStore;
  maxBytes: number;
  roleFor: typeof roleFor;
  currentUser(request: FastifyRequest): Promise<User | undefined>;
  /** Answers the request itself and returns nothing when nobody is signed in. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<User | undefined>;
  hasAllowedOrigin(request: FastifyRequest): boolean;
};

export const PSD_TYPE = 'image/vnd.adobe.photoshop';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NODE_ID = /^\d{1,6}$/;
const PING_INTERVAL_MS = 30_000;
/** Links and files in one question. */
const MAX_LIST = 2000;
/** Older contents a computer may name. */
const MAX_OLDER = 20;
/** A SHA-256 in an address. */
const HASH_LENGTH = 64;
const VERSION = '/api/psds/:psdId/versions/:versionId';
const FOREVER = 'private, max-age=31536000, immutable';

/** Photoshop files, small and large. They are only ever offered as a download. */
export function psdKind(maxBytes: number): BlobKind {
  return {
    type: PSD_TYPE,
    maxBytes,
    inline: false,
    matches: (head) =>
      head.length >= 6 &&
      head.toString('latin1', 0, 4) === '8BPS' &&
      [1, 2].includes(head.readUInt16BE(4)),
  };
}

/** Any name works in the second form. The first one is for programs that only know ASCII. */
export function attachment(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

type Around = {
  editors: Editor[];
  uploader: Person | null;
  openComments: number;
  effectCount: number;
  /** It changed since somebody took it for a task, and nobody told them yet. */
  isChangedForTask: boolean;
};
const publicAsset = (asset: PsdAsset, role: Role, around: Around) => ({
  id: asset.id,
  projectId: asset.projectId,
  name: asset.name,
  hash: asset.hash,
  size: asset.size,
  version: asset.version,
  status: asset.status,
  error: asset.error,
  width: asset.width,
  height: asset.height,
  layerCount: asset.layerCount,
  groupCount: asset.groupCount,
  createdAt: asset.createdAt,
  ...around,
  role,
});
const publicProject = ({ id, name, parentId, createdAt }: Project, role: Role) => ({
  id,
  name,
  /** The folder it is in, or nothing at the top. */
  parentId,
  createdAt,
  role,
});

export async function registerPsdRoutes(
  app: FastifyInstance,
  options: PsdRouteOptions,
): Promise<void> {
  const { library, projects, blobs, requireUser } = options;
  const params = (request: FastifyRequest) => request.params as Record<string, string>;
  const notFound = (reply: FastifyReply, message?: string) =>
    reply.code(404).send({ error: 'not_found', message });
  /** Whoever asks, and what they may do with the files. */
  type Asking = { user: User; role: Role };
  const present = async (assets: readonly PsdAsset[], { user, role }: Asking) => {
    const ids = assets.map(({ id }) => id);
    const editors = await library.team.editors(ids);
    const open = await library.reviews.openInFiles(ids);
    const effects = await library.effectsOn(ids);
    const changed = await library.changedForTasks(ids, user.name);
    const names = await library.team.names(assets.map(({ uploadedBy }) => uploadedBy));
    return assets.map((asset) =>
      publicAsset(asset, role, {
        editors: editors.get(asset.id) ?? [],
        uploader: names.get(asset.uploadedBy ?? '') ?? null,
        openComments: open.get(asset.id) ?? 0,
        effectCount: effects.get(asset.id) ?? 0,
        isChangedForTask: changed.has(asset.id),
      }),
    );
  };
  const presentOne = async (asset: PsdAsset, asking: Asking) =>
    (await present([asset], asking))[0]!;

  /**
   * Finds what the address names and checks what this person may do with it. Without a result
   * the request has been answered.
   */
  const requireAccess = async <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    needed: Role,
    id: string | undefined,
    find: (id: string) => Promise<T | undefined>,
    projectIdOf: (found: T) => string,
    whenGone?: string,
  ): Promise<{ user: User; found: T; role: Role } | undefined> => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const found = id && UUID.test(id) ? await find(id) : undefined;
    if (!found) {
      await notFound(reply, whenGone);
      return undefined;
    }
    const role = options.roleFor(user, { id: projectIdOf(found) });
    if (role === 'editor' || role === needed) return { user, found, role };
    if (role) throw new NotAllowedError('writeLibrary');
    await reply.code(403).send({ error: 'forbidden', message: 'You are not allowed to do that.' });
    return undefined;
  };
  const requireProject = (
    request: FastifyRequest,
    reply: FastifyReply,
    needed: Role,
    find = (id: string) => projects.get(id),
  ) =>
    requireAccess(
      request,
      reply,
      needed,
      params(request).projectId,
      find,
      ({ id }) => id,
      'This folder was deleted.',
    );
  const requireAsset = (
    request: FastifyRequest,
    reply: FastifyReply,
    needed: Role,
    find = (id: string) => library.get(id),
  ) =>
    requireAccess(
      request,
      reply,
      needed,
      params(request).psdId,
      find,
      ({ projectId }) => projectId,
    );
  /** For everything that only exists once a file has been processed. */
  const requirePictures = async (request: FastifyRequest, reply: FastifyReply) => {
    const access = await requireAsset(request, reply, 'viewer');
    if (!access || (await library.hasPictures(access.found))) return access?.found;
    await reply
      .code(409)
      .send({ error: 'not_ready', message: 'This file has not been processed yet.' });
    return undefined;
  };

  /**
   * The content whose pictures an address asks for. It names the one that the page knows, which may
   * have been replaced a moment ago. Those pictures are still the right answer.
   */
  const requireShown = async (request: FastifyRequest, reply: FastifyReply, name: 'v' | 'of') => {
    const query = request.query as Record<string, unknown>;
    const wanted = String(query[name]).slice(0, HASH_LENGTH);
    if (isBlobHash(wanted)) {
      const access = await requireAsset(request, reply, 'viewer');
      if (!access) return undefined;
      const { id, hash } = access.found;
      if (wanted !== hash && (await library.hasEarlierPictures(id, wanted))) return wanted;
    }
    return (await requirePictures(request, reply))?.hash;
  };

  const invalidList = (reply: FastifyReply) =>
    reply.code(400).send({ error: 'invalid_list', message: 'This list cannot be read.' });
  const noContent = (reply: FastifyReply) =>
    reply.code(400).send({ error: 'no_content', message: 'Upload the file first.' });
  /** The content goes to the blob store first. Without a result the request has been answered. */
  const requireContent = async (reply: FastifyReply, hash: unknown) => {
    const blob = isBlobHash(hash) ? await blobs.find(hash) : undefined;
    if (blob?.type === PSD_TYPE) return { hash: blob.hash, size: blob.size };
    if (!blob) await noContent(reply);
    else
      await reply
        .code(415)
        .send({ error: 'unsupported_type', message: 'Only PSD and PSB files can be added.' });
    return undefined;
  };
  const orNoContent = async <T>(reply: FastifyReply, work: () => Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof MissingContentError)) throw error;
      await noContent(reply);
      return undefined;
    }
  };

  /** `version` changes with the content, so addresses with it never have to be asked for again. */
  const sendFile = async (
    request: FastifyRequest,
    reply: FastifyReply,
    key: string,
    type: string,
    version: string,
  ) => {
    const isFixed = (request.query as { v?: unknown }).v === version;
    const cacheControl = isFixed ? FOREVER : 'private, no-cache';
    const { objects: storage } = library.storage;
    return sendObject(request, reply, { storage, key, type, version, cacheControl });
  };

  // ---- Folders

  const EMPTY: FolderSummary = { count: 0, folderCount: 0, covers: [] };
  /** Folders at every depth. Each of them names the one that it is in. */
  app.get('/api/projects', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const summaries = await library.summaries();
    return (await projects.list()).flatMap((project) => {
      const role = options.roleFor(user, project);
      const summary = summaries.get(project.id) ?? EMPTY;
      return role ? [{ ...publicProject(project, role), ...summary }] : [];
    });
  });
  app.post('/api/projects', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    assertMay(user, 'writeLibrary');
    const project = await projects.create(user.id, textOf(request, 'name'));
    await library.folderChanged(project);
    const role = options.roleFor(user, project) ?? 'viewer';
    return reply.code(201).send({ ...publicProject(project, role), ...EMPTY });
  });
  /** A folder in a folder. */
  app.post('/api/projects/:projectId/folders', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    const { found: parent, user, role } = access;
    const project = await projects.create(user.id, textOf(request, 'name'), parent.id);
    await library.folderChanged(project);
    return reply.code(201).send({ ...publicProject(project, role), ...EMPTY });
  });
  app.patch('/api/projects/:projectId', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    const project = await projects.rename(access.found.id, textOf(request, 'name'));
    await library.folderChanged(project);
    return publicProject(project, access.role);
  });
  app.delete('/api/projects/:projectId', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    await projects.remove(access.found.id);
    await library.folderChanged(access.found);
    return { ok: true };
  });
  app.post('/api/projects/:projectId/restore', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor', (id) => projects.getDeleted(id));
    if (!access) return reply;
    const project = await projects.restore(access.found);
    await library.folderChanged(project);
    library.queue.wake();
    return publicProject(project, access.role);
  });

  // ---- Files in a folder

  app.get('/api/projects/:projectId/psds', async (request, reply) => {
    const access = await requireProject(request, reply, 'viewer');
    if (!access) return reply;
    const { found: project, role, user } = access;
    const [assets, path, below, all, summaries] = await Promise.all([
      library.list(project.id),
      projects.around(project.id),
      projects.below(project.id),
      projects.inFolder(project.id),
      library.summaries(project.id),
    ]);
    return {
      project: publicProject(project, role),
      /** The folders that it is in, the outermost first. */
      path,
      folders: all.flatMap((folder) => {
        const mine = options.roleFor(user, folder);
        return mine
          ? [{ ...publicProject(folder, mine), ...(summaries.get(folder.id) ?? EMPTY) }]
          : [];
      }),
      /** Every folder in it, at every depth. News about them can change what is shown here. */
      below,
      maxBytes: options.maxBytes,
      psds: await present(assets, { user, role }),
    };
  });
  /** The content goes to the blob store first. This only gives it a name and a place. */
  app.post('/api/projects/:projectId/psds', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    const { hash, onConflict } = (request.body ?? {}) as { hash?: unknown; onConflict?: unknown };
    const content = await requireContent(reply, hash);
    if (!content) return reply;
    const file = {
      projectId: access.found.id,
      name: textOf(request, 'name'),
      ...content,
      userId: access.user.id,
    };
    const isKnown = onConflict === 'replace' || onConflict === 'keep-both';
    const result = await orNoContent(reply, () =>
      library.add(file, isKnown ? onConflict : undefined),
    );
    if (!result) return reply;
    if ('taken' in result)
      return reply.code(409).send({
        error: 'name_taken',
        message: `There already is a file called “${result.taken.name}” in this folder.`,
      });
    return reply.code(201).send(await presentOne(result.asset, access));
  });

  /** Puts files into another folder. Their address and all that belongs to them stays. */
  app.post('/api/projects/:projectId/moved', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    const { found: folder, user } = access;
    const { ids, onConflict } = (request.body ?? {}) as { ids?: unknown; onConflict?: unknown };
    const isId = (id: unknown) => typeof id === 'string' && UUID.test(id);
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_LIST || !ids.every(isId))
      return invalidList(reply);
    const isKnown = onConflict === 'keep-both' || onConflict === 'skip';
    const result = await library.move({
      ids,
      folderId: folder.id,
      ...(isKnown && { onConflict }),
      mayMove: ({ projectId }) => options.roleFor(user, { id: projectId }) === 'editor',
    });
    if ('taken' in result)
      return reply.code(409).send({
        error: 'name_taken',
        message: takenMessage(result.taken, folder.name),
      });
    const named = (files: readonly PsdAsset[]) => files.map(({ id, name }) => ({ id, name }));
    return { moved: named(result.moved), skipped: named(result.skipped) };
  });

  // shortcut: sends every file, for the search in the pages. Search here once there are many thousands.
  app.get('/api/psds', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const found = (await library.listAll()).flatMap((asset) => {
      const role = options.roleFor(user, { id: asset.projectId });
      return role ? [{ asset, role }] : [];
    });
    const files = await present(
      found.map(({ asset }) => asset),
      { user, role: 'viewer' },
    );
    return files.map((file, index) => ({ ...file, role: found[index]!.role }));
  });

  // ---- One file

  app.get('/api/psds/:psdId', async (request, reply) => {
    const access = await requireAsset(request, reply, 'viewer');
    return access ? presentOne(access.found, access) : reply;
  });
  app.delete('/api/psds/:psdId', async (request, reply) => {
    const access = await requireAsset(request, reply, 'editor');
    if (!access) return reply;
    await library.remove(access.found);
    return { ok: true };
  });
  app.post('/api/psds/:psdId/restore', async (request, reply) => {
    const access = await requireAsset(request, reply, 'editor', (id) => library.getDeleted(id));
    if (!access) return reply;
    return presentOne(await library.restore(access.found), access);
  });
  app.post('/api/psds/:psdId/retry', async (request, reply) => {
    const access = await requireAsset(request, reply, 'editor');
    if (!access) return reply;
    if (access.found.status === 'failed') await library.process(access.found);
    return { ok: true };
  });
  app.get('/api/psds/:psdId/original', async (request, reply) => {
    const access = await requireAsset(request, reply, 'viewer');
    if (!access) return reply;
    const { hash, name } = access.found;
    reply.header('content-disposition', attachment(name));
    return sendFile(request, reply, library.storage.original(hash), PSD_TYPE, hash);
  });

  app.get('/api/psds/:psdId/manifest', async (request, reply) => {
    const hash = await requireShown(request, reply, 'v');
    if (!hash) return reply;
    const key = library.storage.manifest(hash);
    const version = `${hash}-${MANIFEST_VERSION}`;
    return sendFile(request, reply, key, 'application/json', version);
  });
  /** What the text layers say, by the numbers that the manifest gives them. */
  app.get('/api/psds/:psdId/texts', async (request, reply) => {
    const hash = await requireShown(request, reply, 'v');
    if (!hash) return reply;
    try {
      const key = await library.textsOf(hash);
      const version = `${hash}-${TEXTS_VERSION}`;
      return await sendFile(request, reply, key, 'application/json', version);
    } catch (error) {
      if (!(error instanceof ProcessingError)) throw error;
      app.log.error({ event: 'psd_texts_failed', error: error.message, cause: error.cause });
      return reply.code(422).send({ error: 'cannot_read', message: `${error.message}.` });
    }
  });
  for (const size of ['preview', 'thumbnail'] as const)
    app.get(`/api/psds/:psdId/${size}`, async (request, reply) => {
      const hash = await requireShown(request, reply, 'v');
      if (!hash) return reply;
      const key = library.storage.preview(hash, size);
      return sendFile(request, reply, key, 'image/webp', hash);
    });
  /** The pictures layers are put together from. Which ones there are is written in the manifest. */
  app.get('/api/psds/:psdId/pictures/:picture', async (request, reply) => {
    const hash = await requireShown(request, reply, 'of');
    if (!hash) return reply;
    const { picture } = params(request);
    if (!isBlobHash(picture)) return notFound(reply);
    const key = library.storage.picture(hash, picture);
    return sendFile(request, reply, key, 'image/png', picture);
  });
  /**
   * Gives pictures of layers to design files, which keep them even when this file is deleted for
   * good. Answers with those that are not here, so that somebody who has them can upload them.
   */
  app.post('/api/psds/:psdId/pictures/keep', async (request, reply) => {
    const asset = await requirePictures(request, reply);
    if (!asset) return reply;
    const { hashes } = (request.body ?? {}) as { hashes?: unknown };
    if (!Array.isArray(hashes) || !hashes.every(isBlobHash))
      return reply.code(400).send({ error: 'invalid_pictures', message: 'Send a list of hashes.' });
    const missing = await library.keepPictures(asset.hash, hashes, blobs);
    return { missing };
  });
  /** One layer or group as a file to keep. */
  app.get('/api/psds/:psdId/nodes/:nodeId', async (request, reply) => {
    const asset = await requirePictures(request, reply);
    if (!asset) return reply;
    const { nodeId = '' } = params(request);
    const layer = NODE_ID.test(nodeId) ? await library.layer(asset.id, Number(nodeId)) : undefined;
    if (!layer) return notFound(reply);
    try {
      const key = await library.nodePicture(asset, layer);
      if (!key)
        return reply
          .code(404)
          .send({ error: 'empty', message: 'There is nothing to see in this layer.' });
      reply.header('content-disposition', attachment(`${safeFileName(layer.name)}.png`));
      const version = layer.pictureHash ?? `${asset.hash}-${layer.nodeId}`;
      return await sendFile(request, reply, key, 'image/png', version);
    } catch (error) {
      if (!(error instanceof ProcessingError)) throw error;
      app.log.error({ event: 'psd_group_failed', error: error.message, cause: error.cause });
      return reply.code(422).send({ error: 'too_complex', message: error.message });
    }
  });

  // ---- Versions

  const requireVersion = async (request: FastifyRequest, reply: FastifyReply, needed: Role) => {
    const access = await requireAsset(request, reply, needed);
    if (!access) return undefined;
    const { versionId = '' } = params(request);
    const version = UUID.test(versionId)
      ? await library.versions.get(access.found.id, versionId)
      : undefined;
    if (!version) {
      await notFound(reply);
      return undefined;
    }
    return { ...access, version };
  };
  const publicVersions = async (saved: readonly { asset: PsdAsset; version: PsdVersion }[]) => {
    const names = await library.team.names(
      saved.flatMap(({ version }) => [version.createdBy, version.pickedBy]),
    );
    const threads = await library.reviews.countInVersions(saved.map(({ version }) => version.id));
    return saved.map(({ asset, version }) => ({
      id: version.id,
      number: version.number,
      hash: version.hash,
      size: version.size,
      source: version.source,
      restoredFrom: version.restoredFrom,
      isConflict: version.isConflict,
      isCurrent: version.number === asset.version,
      createdAt: version.createdAt,
      author: names.get(version.createdBy ?? '') ?? null,
      isPicked: version.pickedAt !== null,
      pickedAt: version.pickedAt,
      pickedBy: names.get(version.pickedBy ?? '') ?? null,
      expiresAt: version.expiresAt,
      openComments: threads.get(version.id)?.open ?? 0,
      resolvedComments: threads.get(version.id)?.resolved ?? 0,
    }));
  };
  const changedMeanwhile = (reply: FastifyReply) =>
    reply.code(409).send({
      error: 'changed',
      message: 'Somebody saved a newer version in the meantime. Look at it first.',
    });

  app.get('/api/psds/:psdId/versions', async (request, reply) => {
    const access = await requireAsset(request, reply, 'viewer');
    if (!access) return reply;
    const { found: asset } = access;
    const versions = await library.versions.list(asset.id);
    return publicVersions(versions.map((version) => ({ asset, version })));
  });
  /**
   * Takes what somebody saved on their computer. When it was not made from the current version it
   * is kept next to it, and the answer says so.
   */
  app.post('/api/psds/:psdId/versions', async (request, reply) => {
    const access = await requireAsset(request, reply, 'editor');
    if (!access) return reply;
    const { hash, base, older = [] } = (request.body ?? {}) as Record<string, unknown>;
    const isBasis = isBlobHash(base) && Array.isArray(older) && older.every(isBlobHash);
    if (!isBasis || older.length > MAX_OLDER)
      return reply.code(400).send({ error: 'invalid_basis', message: 'Say what it is based on.' });
    const content = await requireContent(reply, hash);
    if (!content) return reply;
    const saved = await orNoContent(reply, async () => {
      const file = { ...content, userId: access.user.id, source: 'computer' } as const;
      return (await library.addVersion(access.found, file, { base, older })) ?? 'gone';
    });
    if (!saved) return reply;
    if (saved === 'gone') return notFound(reply);
    const [version] = await publicVersions([saved]);
    return { version, psd: await presentOne(saved.asset, access) };
  });
  app.post(`${VERSION}/restore`, async (request, reply) => {
    const access = await requireVersion(request, reply, 'editor');
    if (!access) return reply;
    const { found: asset, version, user, role } = access;
    if (textOf(request, 'base') !== asset.hash) return changedMeanwhile(reply);
    try {
      const saved = await library.restoreVersion(asset, version, user.id);
      return saved ? await presentOne(saved.asset, { user, role }) : await notFound(reply);
    } catch (error) {
      if (error instanceof ChangedMeanwhileError) return changedMeanwhile(reply);
      // The version was old enough to be cleaned up just now.
      if (error instanceof MissingContentError) return notFound(reply);
      throw error;
    }
  });

  /** Only for those who may pick, because it says what that would delete. */
  const assertPicker = ({ user, role }: { user: User; role: Role }) => {
    assertMay(user, 'pickVersions');
    if (role !== 'editor') throw new NotAllowedError('writeLibrary');
  };
  const requirePicker = async (request: FastifyRequest, reply: FastifyReply) => {
    const access = await requireVersion(request, reply, 'viewer');
    if (access) assertPicker(access);
    return access;
  };
  app.get(`${VERSION}/pick`, async (request, reply) => {
    const access = await requirePicker(request, reply);
    if (!access) return reply;
    const { found: asset, version } = access;
    const { others, ...plan } = await library.versions.planPick(asset, version);
    const newer = others.filter(
      ({ number, hash }) => number > version.number && hash !== version.hash,
    );
    const names = await library.team.names(newer.map(({ createdBy }) => createdBy));
    const threads = await library.reviews.countInVersions(others.map(({ id }) => id));
    return {
      ...plan,
      count: others.length,
      openComments: [...threads.values()].reduce((sum, { open }) => sum + open, 0),
      newer: newer.map(({ number, createdBy }) => ({
        number,
        author: names.get(createdBy ?? '') ?? null,
      })),
    };
  });
  app.post(`${VERSION}/pick`, async (request, reply) => {
    const access = await requirePicker(request, reply);
    if (!access) return reply;
    const { found: asset, version, user, role } = access;
    try {
      const picked = await library.pickVersion(
        asset,
        version,
        textOf(request, 'newestId'),
        user.id,
      );
      if (!picked) return await notFound(reply);
      const [shown] = await publicVersions([picked]);
      return { version: shown, psd: await presentOne(picked.asset, { user, role }) };
    } catch (error) {
      if (error instanceof ChangedMeanwhileError) return changedMeanwhile(reply);
      if (error instanceof MissingContentError) return notFound(reply);
      throw error;
    }
  });
  app.delete('/api/psds/:psdId/pick', async (request, reply) => {
    const access = await requireAsset(request, reply, 'viewer');
    if (!access) return reply;
    assertPicker(access);
    await library.unpickVersion(access.found, access.user.id);
    return { ok: true };
  });

  app.get(`${VERSION}/original`, async (request, reply) => {
    const access = await requireVersion(request, reply, 'viewer');
    if (!access) return reply;
    const { found: asset, version } = access;
    const [, name = asset.name, ending = ''] = /^(.*)(\.[^.]*)$/.exec(asset.name) ?? [];
    reply.header('content-disposition', attachment(`${name} (version ${version.number})${ending}`));
    return sendFile(request, reply, library.storage.original(version.hash), PSD_TYPE, version.hash);
  });
  for (const size of ['preview', 'thumbnail'] as const)
    app.get(`${VERSION}/${size}`, async (request, reply) => {
      const access = await requireVersion(request, reply, 'viewer');
      if (!access) return reply;
      const { hash } = access.version;
      try {
        await library.makePictures(hash);
      } catch (error) {
        if (!(error instanceof ProcessingError)) throw error;
        return reply.code(422).send({ error: 'no_preview', message: error.message });
      }
      const key = library.storage.preview(hash, size);
      return sendFile(request, reply, key, 'image/webp', hash);
    });

  await registerReviewRoutes(app, {
    library,
    roleFor: options.roleFor,
    requireUser,
    requireAsset: (request, reply) => requireAsset(request, reply, 'viewer'),
    requireVersion: (request, reply) => requireVersion(request, reply, 'viewer'),
    publicVersions,
  });

  // ---- Who is working on a file

  app.post('/api/psds/:psdId/editing', async (request, reply) => {
    const access = await requireAsset(request, reply, 'editor');
    if (!access) return reply;
    await library.team.startEditing(access.found.id, access.user.id);
    library.changed(access.found.projectId);
    return presentOne(access.found, access);
  });
  app.delete('/api/psds/:psdId/editing', async (request, reply) => {
    const access = await requireAsset(request, reply, 'viewer');
    if (!access) return reply;
    await library.team.stopEditing(access.found.id, access.user.id);
    library.changed(access.found.projectId);
    return presentOne(access.found, access);
  });

  // ---- Files on computers that follow the library

  const listOf = (request: FastifyRequest, key: string): Record<string, unknown>[] | undefined => {
    const list = (request.body as Record<string, unknown> | null | undefined)?.[key];
    if (!Array.isArray(list) || list.length > MAX_LIST) return undefined;
    return list.every((entry) => typeof entry === 'object' && entry !== null) ? list : undefined;
  };

  app.get('/api/psds/links', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    return (await library.team.followedBy(user.id)).flatMap(({ asset, folder }) =>
      options.roleFor(user, { id: asset.projectId })
        ? [{ psdId: asset.id, projectId: asset.projectId, name: asset.name, folder }]
        : [],
    );
  });
  /** A computer says what it has and hears what the library has. */
  app.post('/api/psds/links', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    // Following goes both ways. A computer that cannot send its work must not get newer files either.
    assertMay(user, 'writeLibrary');
    const isId = (value: unknown) => typeof value === 'string' && UUID.test(value);
    const links = listOf(request, 'links');
    const isValid = ({ id, psdId, hash }: Record<string, unknown>) =>
      isId(id) && isId(psdId) && (hash === null || isBlobHash(hash));
    if (!links?.every(isValid)) return invalidList(reply);
    const roleIn = (projectId: string) => options.roleFor(user, { id: projectId });
    const found = await library.team.follow(user.id, links as LinkReport[], (asset) =>
      Boolean(roleIn(asset.projectId)),
    );
    const assets = [...found.values()].map(({ asset }) => asset);
    const shown = new Map(
      await Promise.all(
        [...new Set(assets.map(({ projectId }) => projectId))].map(async (projectId) => {
          const inside = assets.filter((asset) => asset.projectId === projectId);
          return [
            projectId,
            await present(inside, { user, role: roleIn(projectId) ?? 'viewer' }),
          ] as const;
        }),
      ),
    );
    return [...found].map(([id, { asset, folder, versionId, isKnown }]) => ({
      id,
      folder,
      versionId,
      isKnown,
      psd: shown.get(asset.projectId)!.find((psd) => psd.id === asset.id),
    }));
  });
  app.delete('/api/psds/links/:linkId', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { linkId = '' } = params(request);
    if (!UUID.test(linkId)) return notFound(reply);
    await library.team.unfollow(user.id, linkId);
    return { ok: true };
  });
  /** Finds files of a computer in the library, by content or at least by name. */
  app.post('/api/psds/match', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const files = listOf(request, 'files');
    const isValid = ({ name, hash }: Record<string, unknown>) =>
      typeof name === 'string' && isBlobHash(hash);
    if (!files?.every(isValid)) return invalidList(reply);
    const asked = (files as { name: string; hash: string }[]).map(({ name, hash }) => ({
      name: cleanName(name),
      hash,
    }));
    const found = await library.team.candidates(
      asked.map(({ name }) => name),
      asked.map(({ hash }) => hash),
    );
    const seen = found.filter(({ asset }) => options.roleFor(user, { id: asset.projectId }));
    return asked.map(({ name, hash }) =>
      seen.flatMap(({ asset, folder, hashes }) => {
        const isKnown = hashes.includes(hash);
        if (!isKnown && asset.name !== name) return [];
        const { id: psdId, projectId, name: called } = asset;
        return [{ psdId, projectId, folder, name: called, isKnown }];
      }),
    );
  });

  app.get('/api/psds/notices', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const notices = await library.team.noticesFor(user.id);
    return notices.filter(({ psd }) => options.roleFor(user, { id: psd.projectId }));
  });
  app.post('/api/psds/notices/read', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    await library.team.markNoticesRead(user.id);
    return { ok: true };
  });

  // ---- News for everyone who is looking at the library

  const onlyForWebsockets = async (request: FastifyRequest, reply: FastifyReply) => {
    if (await requireUser(request, reply)) await reply.code(426).send({ error: 'websocket_only' });
    return reply;
  };
  const sendNews = (socket: WebSocket, request: FastifyRequest) => {
    if (!options.hasAllowedOrigin(request)) return socket.close(1008, 'origin not allowed');
    const listeners: (() => void)[] = [];
    let isOpen = true;
    let isAlive = true;
    const pings = setInterval(() => {
      if (!isAlive) return socket.terminate();
      isAlive = false;
      socket.ping();
    }, PING_INTERVAL_MS);
    socket.on('pong', () => {
      isAlive = true;
    });
    socket.on('close', () => {
      isOpen = false;
      clearInterval(pings);
      for (const stop of listeners) stop();
    });
    options.currentUser(request).then(
      (found) => {
        if (!isOpen) return;
        if (!found) return socket.close(1008, 'unauthorized');
        let user = found;
        const send = (news: object) => socket.send(JSON.stringify(news));
        const lookAgain = async () => {
          const now = await options.currentUser(request);
          if (!now) return socket.close(1008, 'unauthorized');
          user = now;
          send({ account: true });
        };
        listeners.push(
          // It only says where to look again. What is there still has to be asked for.
          library.onChange(({ projectId, others = [], ...about }) => {
            const mayLook = (id: string) => options.roleFor(user, { id }) !== null;
            const [first, ...rest] = [projectId, ...others].filter(mayLook);
            if (first)
              send({ projectId: first, ...(rest.length > 0 && { others: rest }), ...about });
          }),
          library.onAccountChange((userId) => {
            if (userId === user.id) lookAgain().catch(() => socket.close(1011, 'try again'));
          }),
        );
        send({ ready: true });
      },
      () => socket.close(1011, 'try again'),
    );
  };
  app.route({
    method: 'GET',
    url: '/api/psds/events',
    handler: onlyForWebsockets,
    wsHandler: sendNews,
  });
}

const NAMED = 3;
function takenMessage(names: readonly string[], folder: string): string {
  if (names.length === 1) return `There already is a file called “${names[0]}” in “${folder}”.`;
  const more = names.length > NAMED ? ` and ${names.length - NAMED} more` : '';
  const shown = names.slice(0, NAMED).map((name) => `“${name}”`);
  return `${names.length} of these names are in use in “${folder}”: ${shown.join(', ')}${more}.`;
}

function textOf(request: FastifyRequest, key: string): string {
  const value = (request.body as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === 'string' ? value : '';
}
