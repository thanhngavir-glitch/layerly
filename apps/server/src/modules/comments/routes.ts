import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CommentError,
  type Actor,
  type CommentView,
  type Discussions,
} from './discussions.js';
import type { CommentService } from './service.js';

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
export const commentInput = {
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
const startSchema = place.extend(commentInput);
const replySchema = z.object(commentInput);
const changeSchema = z.object({ resolved: z.boolean().optional(), place: place.optional() });
const idSchema = z.string().uuid();
/** Without a thread it is about all of them. */
export const readSchema = z.object({ threadId: idSchema.optional() });

type Params = { threadId?: string; commentId?: string };

/** Answers for what can go wrong with a comment, in all routes of this part of the server. */
export function answerCommentErrors(scope: FastifyInstance): void {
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
}

/** The thread and the comment in an address. */
export function threadOf(request: FastifyRequest): { threadId: string; commentId: string } {
  const { threadId, commentId } = request.params as Params;
  for (const id of [threadId, commentId])
    if (id !== undefined && !idSchema.safeParse(id).success) throw new CommentError('not_found');
  return { threadId: threadId!, commentId: commentId! };
}

export type ThreadRouteOptions<Owner extends { id: string }, View extends { comments: CommentView[] }> = {
  /** The address of the threads of one owner. */
  path: string;
  service: Discussions<View>;
  /** Checks who asks and for what. Answers the request itself and returns nothing when refused. */
  enter(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ actor: Actor; owner: Owner } | undefined>;
  /** Tells others about a change. There is no thread when it was deleted. */
  announce(owner: Owner, threadId: string, thread?: View, notified?: readonly string[]): void;
};

/** Replying, and changing or deleting what was written. It works the same for every kind of thread. */
export function registerThreadRoutes<
  Owner extends { id: string },
  View extends { comments: CommentView[] },
>(scope: FastifyInstance, options: ThreadRouteOptions<Owner, View>): void {
  const { path, service, enter, announce } = options;
  scope.delete(`${path}/:threadId`, async (request, reply) => {
    const context = await enter(request, reply);
    if (!context) return reply;
    const { owner, actor } = context;
    const { threadId } = threadOf(request);
    await service.removeThread(owner.id, threadId, actor);
    announce(owner, threadId);
    return reply.send({ ok: true });
  });
  scope.post(`${path}/:threadId/replies`, async (request, reply) => {
    const context = await enter(request, reply);
    if (!context) return reply;
    const { owner, actor } = context;
    const { threadId } = threadOf(request);
    const text = replySchema.parse(request.body);
    const { thread, notified } = await service.reply(owner.id, threadId, actor, text);
    announce(owner, threadId, thread, notified);
    return reply.code(201).send(thread);
  });
  scope.patch(`${path}/:threadId/replies/:commentId`, async (request, reply) => {
    const context = await enter(request, reply);
    if (!context) return reply;
    const { owner, actor } = context;
    const { threadId, commentId } = threadOf(request);
    const text = replySchema.parse(request.body);
    const { thread, notified } = await service.edit(owner.id, threadId, commentId, actor, text);
    announce(owner, threadId, thread, notified);
    return reply.send(thread);
  });
  scope.delete(`${path}/:threadId/replies/:commentId`, async (request, reply) => {
    const context = await enter(request, reply);
    if (!context) return reply;
    const { owner, actor } = context;
    const { threadId, commentId } = threadOf(request);
    announce(owner, threadId, await service.remove(owner.id, threadId, commentId, actor));
    return reply.send({ ok: true });
  });
}

/** Comments are not part of the document, so undo and copying layers never touch them. */
export async function registerCommentRoutes(
  app: FastifyInstance,
  { service, requireUser, requireFile, announce, tell }: CommentRouteOptions,
): Promise<void> {
  const path = '/api/files/:fileId/comments';
  await app.register(async (scope) => {
    answerCommentErrors(scope);
    const enter = async (request: FastifyRequest, reply: FastifyReply) => {
      const actor = await requireUser(request, reply);
      const owner = actor && (await requireFile(request, reply));
      return owner && { actor, owner };
    };
    const publish = (
      file: { id: string },
      threadId: string,
      thread?: object,
      notified: readonly string[] = [],
    ) => {
      for (const userId of notified) tell(userId, 'notification');
      if (thread) announce(file.id, 'comment_thread', { thread });
      else announce(file.id, 'comment_thread_deleted', { threadId });
    };

    scope.get(path, async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const [threads, people] = await Promise.all([service.list(context.owner.id), service.people()]);
      return reply.send({ threads, people });
    });
    scope.post(path, async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const { owner, actor } = context;
      const { body, mentions, ...at } = startSchema.parse(request.body);
      const { thread, notified } = await service.start(owner.id, actor, at, { body, mentions });
      publish(owner, thread.id, thread, notified);
      return reply.code(201).send(thread);
    });
    scope.patch(`${path}/:threadId`, async (request, reply) => {
      const context = await enter(request, reply);
      if (!context) return reply;
      const { owner, actor } = context;
      const { threadId } = threadOf(request);
      const change = changeSchema.parse(request.body);
      const thread = await service.change(owner.id, threadId, actor, change);
      publish(owner, threadId, thread);
      return reply.send(thread);
    });
    registerThreadRoutes(scope, { path, service, enter, announce: publish });

    scope.get('/api/notifications', async (request, reply) => {
      const user = await requireUser(request, reply);
      return user ? reply.send(await service.notificationsFor(user.id)) : reply;
    });
    scope.post('/api/notifications/read', async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      await service.markRead(user.id, readSchema.parse(request.body ?? {}).threadId);
      return reply.send({ ok: true });
    });
  });
}
