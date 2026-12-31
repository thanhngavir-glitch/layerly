import { join, resolve } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { nodeTreeSchema } from '@design-studio/document';
import type { ServerConfig } from './config.js';
import { tlsOptions } from './config.js';
import type { Database, SqlClient } from './db/index.js';
import type { User } from './db/schema.js';
import {
  AuthService,
  authFailureStatus,
  MIN_PASSWORD_LENGTH,
  type AuthFailure,
} from './modules/auth/service.js';
import { BlobStore, imageKinds, registerBlobRoutes } from './modules/blobs/index.js';
import { CommentService, registerCommentRoutes } from './modules/comments/index.js';
import { registerFileAccessRoutes } from './modules/files/access-routes.js';
import { FileAccessService } from './modules/files/access.js';
import { FileService } from './modules/files/service.js';
import { ThumbnailStore } from './modules/files/thumbnails.js';
import {
  assertMay,
  capabilitiesOf,
  isAccountRole,
  NotAllowedError,
  roleFor,
  roleOf,
} from './modules/permissions/index.js';
import { registerPlane } from './modules/plane/index.js';
import { FolderGoneError, TooDeepError } from './modules/projects/index.js';
import {
  PSD_TYPE,
  psdKind,
  psdVersionSettings,
  registerPsdLibrary,
} from './modules/psd-library/index.js';
import { registerPsdDesigns } from './modules/psd-designs/index.js';
import { registerPsdEffects } from './modules/psd-effects/index.js';
import { registerRecents } from './modules/recents/index.js';
import { registerVtcSso } from './modules/vtc-sso/index.js';
import { isAllowedOrigin, registerSecurity } from './security.js';
import { openStorage, StorageError, type ObjectStorage } from './storage/index.js';
import { RoomManager } from './sync/room-manager.js';
import { decodeBytes, syncMessageSchema } from './sync/protocol.js';

export type AppOptions = {
  config: ServerConfig;
  db: Database;
  sql?: SqlClient;
  staticDir?: string;
  appVersion?: string;
  /** Where the log goes instead of the terminal. */
  logStream?: { write(line: string): void };
  /** What somebody may do in a folder of the library. Tests use it to be someone who may only look. */
  roleFor?: typeof roleFor;
};
export type DesignStudioApp = FastifyInstance & {
  auth: AuthService;
  rooms: RoomManager;
  storage: ObjectStorage;
  /** Everything that answers requests, so that access can be checked for all of it. */
  routes: { method: string; url: string }[];
};

const LIVENESS_INTERVAL_MS = 5000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CLEANUP_INTERVAL_MS = 3_600_000;
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
/** What a new file may start with. Its pictures are stored before and only named here. */
const MAX_CONTENT_BYTES = 16 * 1024 * 1024;

/** Addresses can carry invite codes and tokens, which do not belong in a log. */
const loggedRequest = ({ method, url, ip }: FastifyRequest) => ({
  method,
  path: url.split('?')[0],
  remoteAddress: ip,
});

export async function buildApp(options: AppOptions): Promise<DesignStudioApp> {
  const https = tlsOptions(options.config);
  const fastify = Fastify({
    // Only a proxy on this computer may say who the visitor is. Anyone else could make it up.
    trustProxy: options.config.trustProxy ? 'loopback' : false,
    logger: {
      ...(options.logStream ? { stream: options.logStream } : {}),
      serializers: { req: loggedRequest },
      redact: [
        'req.headers.cookie',
        'req.body',
        'password',
        'currentPassword',
        'token',
        'cookie',
        'set-cookie',
      ],
    },
    ...(https ? { https } : {}),
  }) as unknown as DesignStudioApp;
  const auth = new AuthService(
    options.db,
    options.config,
    fastify.log as unknown as { error: (...args: any[]) => void },
  );
  const fileService = new FileService(options.db);
  const storage = openStorage(options.config);
  const thumbnails = new ThumbnailStore(storage);
  const maxImageBytes = options.config.MAX_IMAGE_MB * 1024 * 1024;
  const maxPsdBytes = options.config.MAX_PSD_MB * 1024 * 1024;
  const blobs = new BlobStore({
    storage,
    dataDir: options.config.DATA_DIR,
    kinds: [...imageKinds(maxImageBytes), psdKind(maxPsdBytes)],
  });
  const rooms = new RoomManager(
    options.db,
    storage,
    options.appVersion ?? '0.1.0',
    fastify.log as unknown as { error: (...args: any[]) => void },
    options.config.SNAPSHOT_RETENTION_HOURS * 3_600_000,
  );
  fastify.auth = auth;
  fastify.rooms = rooms;
  fastify.storage = storage;
  fastify.routes = [];
  fastify.addHook('onRoute', ({ method, url }) => {
    for (const each of [method].flat()) fastify.routes.push({ method: each, url });
  });
  fastify.setErrorHandler(async (error, request, reply) => {
    if (error instanceof NotAllowedError) return reply.code(403).send(error.refusal);
    if (error instanceof FolderGoneError)
      return reply.code(404).send({ error: 'folder_gone', message: error.message });
    if (error instanceof TooDeepError)
      return reply.code(409).send({ error: 'too_deep', message: error.message });
    if (!(error instanceof StorageError)) throw error;
    request.log.error({ event: 'storage_failed', error: error.message });
    // Browsers try again after this answer, and none of them takes it for a missing file.
    return reply.code(503).header('cache-control', 'no-store').send({
      error: 'storage_unavailable',
      message: 'Files cannot be reached right now. Try again in a moment.',
    });
  });
  registerSecurity(fastify, options.config.origins);
  await fastify.register(fastifyCookie);
  await fastify.register(fastifyWebsocket);
  const staticDir = options.staticDir ?? options.config.STATIC_DIR;
  if (staticDir) await fastify.register(fastifyStatic, { root: staticDir, prefix: '/', wildcard: true });

  const sessionCookie = 'design_studio_session';
  const currentUser = async (request: FastifyRequest) =>
    auth.getSession(request.cookies[sessionCookie]);
  const requireUser = async (
    request: FastifyRequest,
    reply: any,
  ): Promise<Awaited<ReturnType<typeof currentUser>> | undefined> => {
    const user = await currentUser(request);
    if (!user) {
      await reply.code(401).send({ error: 'unauthorized' });
      return undefined;
    }
    return user;
  };

  const startSession = (reply: FastifyReply, token: string) =>
    reply.setCookie(sessionCookie, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: Math.floor(options.config.SESSION_TTL_DAYS * 86_400),
    });
  const endSession = (reply: FastifyReply) =>
    reply.clearCookie(sessionCookie, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  const publicUser = (user: User) => ({
    id: user.id,
    email: user.email,
    name: user.name,
    isAdmin: user.isAdmin,
    role: roleOf(user),
    capabilities: capabilitiesOf(user),
  });

  const sendFailure = (reply: FastifyReply, error: AuthFailure) => {
    const failure = authFailureStatus(error);
    return reply.code(failure.status).send({ error, message: failure.message });
  };

  fastify.get('/healthz', async () => ({ ok: true }));
  fastify.get('/api/config', async () => ({
    featureFlags: options.config.featureFlags,
    allowSignup: options.config.ALLOW_SIGNUP === 'true',
    needsSignupCode: options.config.SIGNUP_CODE !== '',
    shareOrigin: options.config.shareOrigin,
    maxImageBytes,
    ...(options.config.DEMO_AUTO_LOGIN === '1' ? { demoAutoLogin: true } : {}),
    ...(options.config.vtcSso ? { vtcSignIn: true } : {}),
  }));
  fastify.post('/api/auth/login', async (request, reply) => {
    const body = request.body as { email?: unknown; password?: unknown };
    const email = typeof body?.email === 'string' ? body.email : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!email || !password)
      return reply
        .code(401)
        .send({ error: 'invalid-password', message: 'Email or password is incorrect' });
    const result = await auth.login(email, password, request.ip);
    if ('error' in result) return sendFailure(reply, result.error);
    startSession(reply, result.token);
    return reply.send({ user: publicUser(result.user) });
  });
  fastify.post('/api/auth/signup', async (request, reply) => {
    const body = request.body as {
      email?: unknown;
      name?: unknown;
      password?: unknown;
      code?: unknown;
    };
    const result = await auth.signup(
      typeof body?.email === 'string' ? body.email : '',
      typeof body?.name === 'string' ? body.name : '',
      typeof body?.password === 'string' ? body.password : '',
      request.ip,
      typeof body?.code === 'string' ? body.code : '',
    );
    if ('error' in result) return sendFailure(reply, result.error);
    startSession(reply, result.token);
    return reply.send({ user: publicUser(result.user) });
  });
  fastify.get('/api/auth/demo-login', async (request, reply) => {
    if (options.config.DEMO_AUTO_LOGIN !== '1') return reply.code(404).send({ error: 'not_found' });
    const query = request.query as { as?: unknown };
    const raw = typeof query?.as === 'string' ? Number(query.as) : 1;
    const result = await auth.demoLogin(Number.isFinite(raw) ? raw : 1);
    if ('error' in result) return sendFailure(reply, result.error);
    startSession(reply, result.token);
    return reply.send({ user: publicUser(result.user) });
  });
  registerVtcSso(fastify, {
    settings: options.config.vtcSso,
    address: options.config.shareOrigin,
    auth,
    startSession,
    closeUser: (userId) => rooms.closeUser(userId),
  });
  fastify.post('/api/auth/logout', async (request, reply) => {
    await auth.logout(request.cookies[sessionCookie]);
    endSession(reply);
    return reply.send({ ok: true });
  });
  // Being signed out is a normal answer here, not an error the browser should report.
  fastify.get('/api/auth/me', async (request, reply) => {
    const user = await currentUser(request);
    if (user) return reply.send(publicUser(user));
    if (request.cookies[sessionCookie]) endSession(reply);
    return reply.send({ user: null });
  });
  fastify.post('/api/auth/password', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const body = request.body as { currentPassword?: unknown; password?: unknown };
    const password = typeof body?.password === 'string' ? body.password : '';
    const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    if (password.length < MIN_PASSWORD_LENGTH) return sendFailure(reply, 'password-too-short');
    const changed = await auth.changePassword(
      user.id,
      current,
      password,
      request.cookies[sessionCookie]!,
    );
    if (!changed)
      return reply
        .code(400)
        .send({ error: 'wrong-password', message: 'Current password is incorrect' });
    rooms.closeUser(user.id);
    return reply.send({ ok: true });
  });
  fastify.post('/api/auth/reset', async (request, reply) => {
    const body = request.body as { token?: unknown; password?: unknown };
    const password = typeof body?.password === 'string' ? body.password : '';
    if (password.length < MIN_PASSWORD_LENGTH) return sendFailure(reply, 'password-too-short');
    const userId =
      typeof body?.token === 'string' ? await auth.resetPassword(body.token, password) : undefined;
    if (!userId)
      return reply.code(400).send({
        error: 'invalid-reset',
        message: 'This link has expired or was already used. Ask an admin for a new one.',
      });
    rooms.closeUser(userId);
    return reply.send({ ok: true });
  });
  const requireAdmin = async (request: FastifyRequest, reply: any) => {
    const user = await requireUser(request, reply);
    if (user) assertMay(user, 'manageAccounts');
    return user;
  };
  /** The code lets anyone in who has it, so only admins get it and nothing on the way keeps it. */
  fastify.get('/api/admin/invite', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return undefined;
    return reply.header('cache-control', 'no-store').send({ code: options.config.SIGNUP_CODE });
  });
  fastify.get('/api/admin/users', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return undefined;
    return reply.send(await auth.listUsers());
  });
  fastify.patch<{ Params: { userId: string } }>(
    '/api/admin/users/:userId',
    async (request, reply) => {
      if (!(await requireAdmin(request, reply))) return undefined;
      const { userId } = request.params;
      if (!UUID.test(userId) || !(await auth.find(userId)))
        return reply.code(404).send({ error: 'not_found' });
      const body = request.body as { disabled?: unknown; isAdmin?: unknown; role?: unknown };
      if (body?.role !== undefined && !isAccountRole(body.role))
        return reply.code(400).send({ error: 'unknown_role', message: 'There is no such role.' });
      if (typeof body?.disabled === 'boolean') {
        if (!(await auth.setDisabled(userId, body.disabled))) return sendFailure(reply, 'admin-last');
        if (body.disabled) rooms.closeUser(userId);
      }
      if (typeof body?.isAdmin === 'boolean' && !(await auth.setAdmin(userId, body.isAdmin)))
        return sendFailure(reply, 'admin-last');
      if (isAccountRole(body?.role) && !(await auth.setRole(userId, body.role)))
        return sendFailure(reply, 'admin-last');
      const changed = await auth.find(userId);
      if (changed) await library.accountChanged(changed);
      rooms.tell(userId, 'account');
      return reply.send({ ok: true });
    },
  );
  fastify.post<{ Params: { userId: string } }>(
    '/api/admin/users/:userId/reset',
    async (request, reply) => {
      if (!(await requireAdmin(request, reply))) return undefined;
      const link = await auth.createResetToken(request.params.userId);
      return link ? reply.send(link) : reply.code(404).send({ error: 'not_found' });
    },
  );

  fastify.get('/api/files', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const files = await fileService.list(user.id);
    return reply.send(
      await Promise.all(
        files.map(async (file) => ({ ...file, thumbnailAt: await thumbnails.savedAt(file.id) })),
      ),
    );
  });
  fastify.get<{ Params: { fileId: string } }>('/api/files/:fileId', async (request, reply) => {
    const file = await requireFile(request, reply);
    return file ? reply.send(file) : undefined;
  });
  fastify.post('/api/files', { bodyLimit: MAX_CONTENT_BYTES }, async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const body = request.body as { name?: unknown; content?: unknown };
    const content = nodeTreeSchema.array().optional().safeParse(body?.content);
    if (!content.success) return reply.code(400).send({ error: 'invalid_content' });
    const file = await fileService.create(user.id, typeof body?.name === 'string' ? body.name : 'Untitled');
    if (content.data) await rooms.fillFile(file.id, content.data);
    else await rooms.seedFile(file.id, options.config.DEMO_AUTO_LOGIN === '1');
    return reply.code(201).send(file);
  });
  fastify.patch<{ Params: { fileId: string } }>('/api/files/:fileId', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const file = await fileService.get(request.params.fileId);
    if (!file || file.ownerId !== user.id) return reply.code(404).send({ error: 'not_found' });
    const body = request.body as { name?: unknown };
    return reply.send(
      await fileService.rename(file.id, typeof body?.name === 'string' ? body.name : file.name),
    );
  });
  fastify.delete<{ Params: { fileId: string } }>('/api/files/:fileId', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const file = await fileService.get(request.params.fileId);
    if (!file || file.ownerId !== user.id) return reply.code(404).send({ error: 'not_found' });
    const design = await designs.ofFile(file.id);
    const removeFromPlane = await planeLinks.beforeFileRemoved(file.id);
    await fileService.remove(file.id);
    removeFromPlane(user.name, request);
    await rooms.closeFile(file.id);
    if (design) await designs.forget(design);
    // The file is gone already, also when its picture has to stay for now.
    await thumbnails.remove(file.id).catch((error: unknown) => {
      request.log.error({ event: 'thumbnail_not_removed', error: String(error) });
    });
    return reply.send({ ok: true });
  });
  fastify.addContentTypeParser(
    'image/png',
    { parseAs: 'buffer', bodyLimit: MAX_THUMBNAIL_BYTES },
    (_request, body, done) => done(null, body),
  );
  /**
   * A file that this person may open. They may then also refresh its picture. For everybody else the
   * answer is the same as for a file that does not exist.
   */
  const requireFile = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const { fileId } = request.params as { fileId: string };
    const file = await fileService.getFor(user, fileId);
    if (!file) await reply.code(404).send({ error: 'not_found' });
    return file;
  };
  fastify.get('/api/files/:fileId/thumbnail', async (request, reply) => {
    const file = await requireFile(request, reply);
    if (!file) return undefined;
    const picture = await thumbnails.read(file.id);
    if (!picture) return reply.code(404).send({ error: 'not_found' });
    return reply
      .header('content-type', 'image/png')
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(picture);
  });
  fastify.put('/api/files/:fileId/thumbnail', async (request, reply) => {
    const file = await requireFile(request, reply);
    if (!file) return undefined;
    if (!ThumbnailStore.isPng(request.body)) return reply.code(400).send({ error: 'not_a_png' });
    await thumbnails.save(file.id, request.body);
    return reply.send({ ok: true });
  });

  /** Unlike other requests, a websocket needs an origin as soon as the addresses are configured. */
  const mayConnect = ({ origin, host }: FastifyRequest['headers']) => {
    const { origins } = options.config;
    return origin ? isAllowedOrigin(origin, origins, host) : origins.length === 0;
  };
  await registerBlobRoutes(fastify, {
    storage,
    store: blobs,
    requireUser,
    checkType: (user, type) => {
      if (type === PSD_TYPE) assertMay(user, 'writeLibrary');
    },
  });
  await registerCommentRoutes(fastify, {
    service: new CommentService(options.db),
    requireUser,
    requireFile,
    announce: (fileId, event, payload) => rooms.announce(fileId, event, payload),
    tell: (userId, event, payload) => rooms.tell(userId, event, payload),
  });
  const library = await registerPsdLibrary(fastify, {
    db: options.db,
    storage,
    dataDir: options.config.DATA_DIR,
    memory: options.config.PSD_MEMORY_MB * 1024 * 1024,
    ...psdVersionSettings(options.config),
    maxBytes: maxPsdBytes,
    blobs,
    roleFor: options.roleFor ?? roleFor,
    currentUser,
    requireUser,
    hasAllowedOrigin: ({ headers }) => mayConnect(headers),
  });

  await registerPsdEffects(fastify, {
    ...{ db: options.db, storage, dataDir: options.config.DATA_DIR, library, requireUser },
    roleFor: options.roleFor ?? roleFor,
  });

  const planeLinks = registerPlane(fastify, {
    ...{ db: options.db, secret: options.config.PLUGIN_KEY_SECRET, requireUser, requireFile },
    ...{ library, shareOrigin: options.config.shareOrigin, files: fileService },
    roleFor: options.roleFor ?? roleFor,
    frameName: (fileId, nodeId) =>
      rooms.read(fileId, (doc) => doc.getNode(nodeId, false)?.properties.name),
  });

  registerFileAccessRoutes(fastify, {
    ...{ access: new FileAccessService(options.db), requireUser, requireFile },
    onChange: (file, user, request) => {
      rooms.accessChanged(file);
      // Whoever still has the file open is told, for example because other people can be mentioned now.
      rooms.announce(file.id, 'access_changed');
      planeLinks.renewNames(file.id, user.name, request);
    },
  });

  const designs = await registerPsdDesigns(fastify, {
    ...{ db: options.db, library, rooms, files: fileService, blobs, requireUser, requireFile },
    bundledFonts: join(staticDir ?? resolve(import.meta.dirname, '../../web/public'), 'fonts'),
    fontFolders: options.config.fontFolders,
    memory: options.config.PSD_MEMORY_MB * 1024 * 1024,
    roleFor: options.roleFor ?? roleFor,
  });

  registerRecents(fastify, {
    ...{ db: options.db, library, requireUser, requireFile },
    roleFor: options.roleFor ?? roleFor,
    thumbnailAt: (fileId) => thumbnails.savedAt(fileId),
  });

  fastify.get('/sync', { websocket: true }, (socket, request) => {
    let client: Awaited<ReturnType<RoomManager['join']>> | undefined;
    let queue = Promise.resolve();
    const processMessage = async (raw: Buffer) => {
      try {
        const message = syncMessageSchema.parse(JSON.parse(raw.toString()));
        if (message.type === 'join') {
          if (client) return;
          const user = await currentUser(request);
          if (!user) {
            socket.close(1008, 'unauthorized');
            return;
          }
          client = await rooms.join(
            socket,
            user,
            message.fileId,
            crypto.randomUUID(),
            message.appVersion,
            message.version,
          );
        } else if (!client) {
          if (socket.readyState === 1) socket.close(1008, 'join required');
        }
        else if (message.type === 'update')
          await rooms.update(client, message.clientSeq, decodeBytes(message.update));
        else if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong' }));
        else if (message.type === 'presence') rooms.presence(client, message.data);
      } catch (error) {
        fastify.log.warn(
          {
            event: 'sync_message_error',
            error: error instanceof Error ? error.message : String(error),
          },
          'Invalid sync message',
        );
        // The file cannot be opened now. The browser connects again by itself.
        if (error instanceof StorageError) return socket.close(1013, 'storage unavailable');
        socket.send(
          JSON.stringify({
            type: 'error',
            code: 'INVALID_MESSAGE',
            message: 'The message could not be processed.',
          }),
        );
      }
    };
    if (!mayConnect(request.headers)) {
      socket.close(1008, 'origin not allowed');
      return;
    }
    // A computer that loses its network never says goodbye; without this its cursor would stay.
    let alive = true;
    socket.on('pong', () => {
      alive = true;
    });
    const liveness = setInterval(() => {
      if (!alive) socket.terminate();
      alive = false;
      socket.ping();
    }, LIVENESS_INTERVAL_MS);
    socket.on('message', (raw) => {
      alive = true;
      queue = queue.then(() => processMessage(raw as Buffer));
    });
    // Queued behind the messages that arrived first, so closing a tab never drops its last edit.
    socket.on('close', () => {
      clearInterval(liveness);
      queue = queue.then(() => {
        if (client) rooms.leave(client);
      });
    });
  });
  // The pages of the app have addresses of their own, but all of them are the same file.
  fastify.setNotFoundHandler(async ({ url }, reply) =>
    staticDir && !url.startsWith('/api/')
      ? reply.sendFile('index.html')
      : reply.code(404).send({ error: 'not_found' }),
  );
  const cleanUp = () =>
    void storage.cleanUp().catch((error: unknown) => {
      fastify.log.error({ event: 'storage_cleanup_failed', error: String(error) });
    });
  let cleaning: ReturnType<typeof setInterval> | undefined;
  fastify.addHook('onReady', async () => {
    cleanUp();
    cleaning = setInterval(cleanUp, CLEANUP_INTERVAL_MS);
    cleaning.unref();
    const { DEMO_AUTO_LOGIN, DEMO_PASSWORD } = options.config;
    if (DEMO_AUTO_LOGIN === '1' && DEMO_PASSWORD) await auth.setDemoPassword(DEMO_PASSWORD);
  });
  fastify.addHook('onClose', async () => {
    clearInterval(cleaning);
    await rooms.close();
    if (options.sql) await options.sql.end({ timeout: 5 });
  });
  return fastify;
}
