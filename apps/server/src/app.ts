import { mkdir } from 'node:fs/promises';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { ServerConfig } from './config.js';
import { tlsOptions } from './config.js';
import type { Database, SqlClient } from './db/index.js';
import { AuthService, authFailureStatus } from './modules/auth/service.js';
import { FileService } from './modules/files/service.js';
import { RoomManager } from './sync/room-manager.js';
import { decodeBytes, syncMessageSchema } from './sync/protocol.js';

export type AppOptions = { config: ServerConfig; db: Database; sql?: SqlClient; staticDir?: string; appVersion?: string };
export type DesignStudioApp = FastifyInstance & { auth: AuthService; rooms: RoomManager };

export async function buildApp(options: AppOptions): Promise<DesignStudioApp> {
  const https = tlsOptions(options.config);
  const fastify = Fastify({ logger: { redact: ['req.headers.cookie', 'req.body.password', 'password', 'cookie', 'set-cookie'] }, ...(https ? { https } : {}) }) as unknown as DesignStudioApp;
  const auth = new AuthService(options.db, options.config, fastify.log as unknown as { error: (...args: any[]) => void });
  const fileService = new FileService(options.db);
  const rooms = new RoomManager(options.db, options.config.DATA_DIR, options.appVersion ?? '0.1.0', fastify.log as unknown as { error: (...args: any[]) => void }, options.config.SNAPSHOT_RETENTION_HOURS * 3_600_000);
  fastify.auth = auth; fastify.rooms = rooms;
  await fastify.register(fastifyCookie);
  await fastify.register(fastifyWebsocket);
  const staticDir = options.staticDir ?? options.config.STATIC_DIR;
  if (staticDir) await fastify.register(fastifyStatic, { root: staticDir, prefix: '/' });
  await mkdir(options.config.DATA_DIR, { recursive: true });

  const sessionCookie = 'design_studio_session';
  const currentUser = async (request: FastifyRequest) => auth.getSession(request.cookies[sessionCookie]);
  const requireUser = async (request: FastifyRequest, reply: any): Promise<Awaited<ReturnType<typeof currentUser>> | undefined> => { const user = await currentUser(request); if (!user) { await reply.code(401).send({ error: 'unauthorized' }); return undefined; } return user; };

  fastify.get('/healthz', async () => ({ ok: true }));
  fastify.get('/api/config', async () => ({ featureFlags: options.config.featureFlags }));
  fastify.post('/api/auth/login', async (request, reply) => {
    const body = request.body as { email?: unknown; password?: unknown };
    const email = typeof body?.email === 'string' ? body.email : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!email || !password) return reply.code(400).send({ error: 'email_and_password_required' });
    const result = await auth.login(email, password, request.ip);
    if ('error' in result) { const failure = authFailureStatus(result.error); return reply.code(failure.status).send({ error: result.error, message: failure.message }); }
    reply.setCookie(sessionCookie, result.token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: Math.floor(options.config.SESSION_TTL_DAYS * 86_400) });
    return reply.send({ user: { id: result.user.id, email: result.user.email, name: result.user.name } });
  });
  fastify.post('/api/auth/logout', async (request, reply) => { await auth.logout(request.cookies[sessionCookie]); reply.clearCookie(sessionCookie, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' }); return reply.send({ ok: true }); });
  fastify.get('/api/auth/me', async (request, reply) => { const user = await requireUser(request, reply); return user ? reply.send({ id: user.id, email: user.email, name: user.name }) : undefined; });

  fastify.get('/api/files', async (request, reply) => { const user = await requireUser(request, reply); return user ? reply.send(await fileService.list(user.id)) : undefined; });
  fastify.post('/api/files', async (request, reply) => { const user = await requireUser(request, reply); if (!user) return undefined; const body = request.body as { name?: unknown }; return reply.code(201).send(await fileService.create(user.id, typeof body?.name === 'string' ? body.name : 'Untitled')); });
  fastify.patch<{ Params: { fileId: string } }>('/api/files/:fileId', async (request, reply) => { const user = await requireUser(request, reply); if (!user) return undefined; const file = await fileService.get(request.params.fileId); if (!file || file.ownerId !== user.id) return reply.code(404).send({ error: 'not_found' }); const body = request.body as { name?: unknown }; return reply.send(await fileService.rename(file.id, typeof body?.name === 'string' ? body.name : file.name)); });
  fastify.delete<{ Params: { fileId: string } }>('/api/files/:fileId', async (request, reply) => { const user = await requireUser(request, reply); if (!user) return undefined; const file = await fileService.get(request.params.fileId); if (!file || file.ownerId !== user.id) return reply.code(404).send({ error: 'not_found' }); await fileService.remove(file.id); return reply.send({ ok: true }); });

  fastify.get('/sync', { websocket: true }, (socket, request) => {
    let client: Awaited<ReturnType<RoomManager['join']>> | undefined;
    let queue = Promise.resolve();
    const processMessage = async (raw: Buffer) => {
      try {
        const message = syncMessageSchema.parse(JSON.parse(raw.toString()));
        if (message.type === 'join') {
          if (client) return;
          const user = await currentUser(request);
          if (!user) { socket.close(1008, 'unauthorized'); return; }
          client = await rooms.join(socket, user, message.fileId, crypto.randomUUID(), message.appVersion, message.version);
        } else if (!client) socket.close(1008, 'join required');
        else if (message.type === 'update') await rooms.update(client, message.clientSeq, decodeBytes(message.update));
        else if (message.type === 'presence') rooms.presence(client, message.data);
      } catch (error) { fastify.log.warn({ event: 'sync_message_error', error: error instanceof Error ? error.message : String(error) }, 'Invalid sync message'); socket.send(JSON.stringify({ type: 'error', code: 'INVALID_MESSAGE', message: 'Thông điệp không hợp lệ' })); }
    };
    const origin = request.headers.origin;
    if (options.config.APP_ORIGIN && origin !== options.config.APP_ORIGIN) { socket.close(1008, 'origin not allowed'); return; }
    socket.on('message', raw => { queue = queue.then(() => processMessage(raw as Buffer)); });
    socket.on('close', () => { if (client) rooms.leave(client); });
  });
  if (staticDir) fastify.get('/*', async (_request, reply) => reply.sendFile('index.html'));
  fastify.addHook('onClose', async () => { await rooms.close(); if (options.sql) await options.sql.end({ timeout: 5 }); });
  return fastify;
}
