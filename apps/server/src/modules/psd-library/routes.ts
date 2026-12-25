import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { WebSocket } from '@fastify/websocket';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { MANIFEST_VERSION, safeFileName } from '@design-studio/psd-io';
import type { User } from '../../db/schema.js';
import { BlobError, isBlobHash, type BlobKind, type BlobStore } from '../blobs/index.js';
import type { Role, roleFor } from '../permissions/index.js';
import type { Project, ProjectService } from '../projects/index.js';
import { ProcessingError } from './run-worker.js';
import type { PsdLibrary } from './service.js';
import { exists } from './storage.js';
import type { PsdAsset } from './tables.js';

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

const PSD_TYPE = 'image/vnd.adobe.photoshop';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NODE_ID = /^\d{1,6}$/;
const PING_INTERVAL_MS = 30_000;
const KEPT_AT_ONCE = 8;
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

const publicAsset = (asset: PsdAsset, role: Role) => ({
  id: asset.id,
  projectId: asset.projectId,
  name: asset.name,
  hash: asset.hash,
  size: asset.size,
  status: asset.status,
  error: asset.error,
  width: asset.width,
  height: asset.height,
  layerCount: asset.layerCount,
  groupCount: asset.groupCount,
  createdAt: asset.createdAt,
  role,
});
const publicProject = ({ id, name, createdAt }: Project, role: Role) => ({
  id,
  name,
  createdAt,
  role,
});

export async function registerPsdRoutes(
  app: FastifyInstance,
  options: PsdRouteOptions,
): Promise<void> {
  const { library, projects, blobs, requireUser } = options;
  const params = (request: FastifyRequest) => request.params as Record<string, string>;
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'not_found' });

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
  ): Promise<{ user: User; found: T; role: Role } | undefined> => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const found = id && UUID.test(id) ? await find(id) : undefined;
    if (!found) {
      await notFound(reply);
      return undefined;
    }
    const role = options.roleFor(user, { id: projectIdOf(found) });
    if (role === 'editor' || role === needed) return { user, found, role };
    await reply.code(403).send({ error: 'forbidden', message: 'You are not allowed to do that.' });
    return undefined;
  };
  const requireProject = (
    request: FastifyRequest,
    reply: FastifyReply,
    needed: Role,
    find = (id: string) => projects.get(id),
  ) => requireAccess(request, reply, needed, params(request).projectId, find, ({ id }) => id);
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

  /** `version` changes with the content, so addresses with it never have to be asked for again. */
  const sendFile = async (
    request: FastifyRequest,
    reply: FastifyReply,
    path: string,
    type: string,
    version: string,
  ) => {
    const info = await stat(path).catch(() => undefined);
    if (!info) return notFound(reply);
    const etag = `"${version}"`;
    const isFixed = (request.query as { v?: unknown }).v === version;
    reply
      .header('etag', etag)
      .header('cache-control', isFixed ? FOREVER : 'private, no-cache')
      .header('x-content-type-options', 'nosniff');
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply
      .header('content-type', type)
      .header('content-length', info.size)
      .send(createReadStream(path));
  };

  // ---- Folders

  app.get('/api/projects', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const summaries = await library.summaries();
    return (await projects.list()).flatMap((project) => {
      const role = options.roleFor(user, project);
      const summary = summaries.get(project.id) ?? { count: 0, covers: [] };
      return role ? [{ ...publicProject(project, role), ...summary }] : [];
    });
  });
  app.post('/api/projects', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const project = await projects.create(user.id, textOf(request, 'name'));
    library.changed(project.id);
    const role = options.roleFor(user, project) ?? 'viewer';
    return reply.code(201).send({ ...publicProject(project, role), count: 0, covers: [] });
  });
  app.patch('/api/projects/:projectId', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    const project = await projects.rename(access.found.id, textOf(request, 'name'));
    library.changed(project.id);
    return publicProject(project, access.role);
  });
  app.delete('/api/projects/:projectId', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    await projects.remove(access.found.id);
    library.changed(access.found.id);
    return { ok: true };
  });
  app.post('/api/projects/:projectId/restore', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor', (id) => projects.getDeleted(id));
    if (!access) return reply;
    const project = await projects.restore(access.found.id);
    library.changed(project.id);
    library.queue.wake();
    return publicProject(project, access.role);
  });

  // ---- Files in a folder

  app.get('/api/projects/:projectId/psds', async (request, reply) => {
    const access = await requireProject(request, reply, 'viewer');
    if (!access) return reply;
    const { found: project, role } = access;
    const assets = await library.list(project.id);
    return {
      project: publicProject(project, role),
      maxBytes: options.maxBytes,
      psds: assets.map((asset) => publicAsset(asset, role)),
    };
  });
  /** The content goes to the blob store first. This only gives it a name and a place. */
  app.post('/api/projects/:projectId/psds', async (request, reply) => {
    const access = await requireProject(request, reply, 'editor');
    if (!access) return reply;
    const { hash, onConflict } = (request.body ?? {}) as { hash?: unknown; onConflict?: unknown };
    const blob = isBlobHash(hash) ? await blobs.find(hash) : undefined;
    if (!blob)
      return reply.code(400).send({ error: 'no_content', message: 'Upload the file first.' });
    if (blob.type !== PSD_TYPE)
      return reply
        .code(415)
        .send({ error: 'unsupported_type', message: 'Only PSD and PSB files can be added.' });
    const result = await library.add(
      {
        projectId: access.found.id,
        name: textOf(request, 'name'),
        hash: blob.hash,
        size: blob.size,
        userId: access.user.id,
      },
      onConflict === 'replace' || onConflict === 'keep-both' ? onConflict : undefined,
    );
    if ('taken' in result)
      return reply.code(409).send({
        error: 'name_taken',
        message: `There already is a file called “${result.taken.name}” in this folder.`,
      });
    return reply.code(201).send(publicAsset(result.asset, access.role));
  });

  // ---- One file

  app.get('/api/psds/:psdId', async (request, reply) => {
    const access = await requireAsset(request, reply, 'viewer');
    return access ? publicAsset(access.found, access.role) : reply;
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
    return publicAsset(await library.restore(access.found), access.role);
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
    const asset = await requirePictures(request, reply);
    if (!asset) return reply;
    const path = library.storage.manifest(asset.hash);
    const version = `${asset.hash}-${MANIFEST_VERSION}`;
    return sendFile(request, reply, path, 'application/json', version);
  });
  for (const size of ['preview', 'thumbnail'] as const)
    app.get(`/api/psds/:psdId/${size}`, async (request, reply) => {
      const asset = await requirePictures(request, reply);
      if (!asset) return reply;
      const path = library.storage.preview(asset.hash, size);
      return sendFile(request, reply, path, 'image/webp', asset.hash);
    });
  /** The pictures layers are put together from. Which ones there are is written in the manifest. */
  app.get('/api/psds/:psdId/pictures/:picture', async (request, reply) => {
    const asset = await requirePictures(request, reply);
    if (!asset) return reply;
    const { picture } = params(request);
    if (!isBlobHash(picture)) return notFound(reply);
    const path = library.storage.picture(asset.hash, picture);
    return sendFile(request, reply, path, 'image/png', picture);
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
    const waiting = [...new Set(hashes)];
    const missing: string[] = [];
    const keep = async (hash: string) => {
      if (await blobs.find(hash)) return true;
      const path = library.storage.picture(asset.hash, hash);
      if (!(await exists(path))) return false;
      return blobs.save(createReadStream(path), hash).then(
        () => true,
        (error: unknown) => {
          if (error instanceof BlobError) return false;
          throw error;
        },
      );
    };
    const work = async () => {
      for (let hash = waiting.pop(); hash; hash = waiting.pop())
        if (!(await keep(hash))) missing.push(hash);
    };
    await Promise.all(Array.from({ length: KEPT_AT_ONCE }, work));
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
      const path = await library.nodePicture(asset, layer);
      if (!path)
        return reply
          .code(404)
          .send({ error: 'empty', message: 'There is nothing to see in this layer.' });
      reply.header('content-disposition', attachment(`${safeFileName(layer.name)}.png`));
      const version = layer.pictureHash ?? `${asset.hash}-${layer.nodeId}`;
      return await sendFile(request, reply, path, 'image/png', version);
    } catch (error) {
      if (!(error instanceof ProcessingError)) throw error;
      app.log.error({ event: 'psd_group_failed', error: error.message, cause: error.cause });
      return reply.code(422).send({ error: 'too_complex', message: error.message });
    }
  });

  // ---- News for everyone who is looking at the library

  const onlyForWebsockets = async (request: FastifyRequest, reply: FastifyReply) => {
    if (await requireUser(request, reply)) await reply.code(426).send({ error: 'websocket_only' });
    return reply;
  };
  const sendNews = (socket: WebSocket, request: FastifyRequest) => {
    if (!options.hasAllowedOrigin(request)) return socket.close(1008, 'origin not allowed');
    let stopListening: (() => void) | undefined;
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
      stopListening?.();
    });
    options.currentUser(request).then(
      (user) => {
        if (!isOpen) return;
        if (!user) return socket.close(1008, 'unauthorized');
        // It only says where to look again. What is there still has to be asked for.
        stopListening = library.onChange((projectId) => {
          if (options.roleFor(user, { id: projectId })) socket.send(JSON.stringify({ projectId }));
        });
        socket.send(JSON.stringify({ ready: true }));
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

function textOf(request: FastifyRequest, key: string): string {
  const value = (request.body as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === 'string' ? value : '';
}
