import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CommentError, type Actor, type Change, type CommentService, type ThreadView } from './service.js';

export type CommentRouteOptions = {
  service: CommentService;
  /** Both answer the request themselves and return nothing when it is refused. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<Actor | undefined>;
  requireFile(request: FastifyRequest, reply: FastifyReply): Promise<{ id: string } | undefined>;
  /** Tells everyone who has the file open. */
  announce(fileId: string, event: string, payload: object): void;
  /** Tells one person, whatever file they have open. */
  tell(userId: string, event: string, payload?: object): void;
};

const MAX_BODY = 5000;
const position = z.number().finite();
const input = {
  body: z.string().trim().min(1).max(MAX_BODY),
  mentions: z.array(z.string().uuid()).max(50).default([]),
};
const place = z.object({
  pageId: z.string().min(1).max(100),
  x: position,
  y: position,
  nodeId: z.string().min(1).max(100).nullish(),
  nodeX: position.nullish(),
  nodeY: position.nullish(),
});
const startSchema = place.extend(input);
const replySchema = z.object(input);
const changeSchema = z.object({ resolved: z.boolean().optional(), place: place.optional() });
const idSchema = z.string().uuid();

type Params = { fileId: string; threadId: string; commentId: string };

/** Comments are not part of the document, so undo and copying layers never touch them. */
export async function registerCommentRoutes(
  app: FastifyInstance,
  { service, requireUser, requireFile, announce, tell }: CommentRouteOptions,
): Promise<void> {
  await app.register(async (scope) => {
    scope.setErrorHandler(async (error, _request, reply) => {
      if (error instanceof z.ZodError)
        return reply
          .code(400)
          .send({ error: 'invalid_comment', message: 'Write something first, up to 5,000 characters.' });
      if (!(error instanceof CommentError)) throw error;
      return error.code === 'forbidden'
        ? reply.code(403).send({ error: 'forbidden', message: 'Only the person who wrote it can change this.' })
        : reply.code(404).send({ error: 'not_found', message: 'This comment no longer exists.' });
    });

    /** Checks who asks and for which file before anything else is looked at. */
    const enter = async (request: FastifyRequest, reply: FastifyReply) => {
      const actor = await requireUser(request, reply);
      if (!actor) return undefined;
      const file = await requireFile(request, reply);
      if (!file) return undefined;
      const { threadId, commentId } = request.params as Partial<Params>;
      for (const id of [threadId, commentId])
        if (id !== undefined && !idSchema.safeParse(id).success) throw new CommentError('not_found');
      return { actor, fileId: file.id, threadId: threadId!, commentId: commentId! };
    };
    const publish = (fileId: string, thread: ThreadView) => {
      announce(fileId, 'comment_thread', { thread });
      return thread;
    };
    const publishChange = (fileId: string, { thread, notified }: Change) => {
      for (const userId of notified) tell(userId, 'notification');
      return publish(fileId, thread);
    };

    scope.get('/api/files/:fileId/comments', async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const [threads, people] = await Promise.all([service.list(context.fileId), service.people()]);
      return reply.send({ threads, people });
    });
    scope.post('/api/files/:fileId/comments', async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const { body, mentions, ...at } = startSchema.parse(request.body);
      const change = await service.start(context.fileId, context.actor, at, { body, mentions });
      return reply.code(201).send(publishChange(context.fileId, change));
    });
    scope.patch('/api/files/:fileId/comments/:threadId', async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const { fileId, threadId, actor } = context;
      const change = changeSchema.parse(request.body);
      return reply.send(publish(fileId, await service.change(fileId, threadId, actor, change)));
    });
    scope.delete('/api/files/:fileId/comments/:threadId', async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      await service.removeThread(context.fileId, context.threadId, context.actor);
      announce(context.fileId, 'comment_thread_deleted', { threadId: context.threadId });
      return reply.send({ ok: true });
    });
    scope.post('/api/files/:fileId/comments/:threadId/replies', async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const change = await service.reply(
        context.fileId,
        context.threadId,
        context.actor,
        replySchema.parse(request.body),
      );
      return reply.code(201).send(publishChange(context.fileId, change));
    });
    const ONE = '/api/files/:fileId/comments/:threadId/replies/:commentId';
    scope.patch(ONE, async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const { fileId, threadId, commentId, actor } = context;
      const text = replySchema.parse(request.body);
      return reply.send(
        publishChange(fileId, await service.edit(fileId, threadId, commentId, actor, text)),
      );
    });
    scope.delete(ONE, async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const { fileId, threadId, commentId, actor } = context;
      const thread = await service.remove(fileId, threadId, commentId, actor);
      if (thread) publish(fileId, thread);
      else announce(fileId, 'comment_thread_deleted', { threadId });
      return reply.send({ ok: true });
    });

    scope.get('/api/notifications', async (request, reply) => {
      const user = await requireUser(request, reply);
      return user ? reply.send(await service.notificationsFor(user.id)) : reply;
    });
    scope.post('/api/notifications/read', async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      const { threadId } = z.object({ threadId: z.string().uuid().optional() }).parse(request.body ?? {});
      await service.markRead(user.id, threadId);
      return reply.send({ ok: true });
    });
  });
}
