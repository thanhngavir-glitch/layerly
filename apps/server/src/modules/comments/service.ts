import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import {
  comments,
  commentThreads,
  files,
  notifications,
  users,
  type Mention,
} from '../../db/schema.js';

export type CommentView = {
  id: string;
  author: { id: string; name: string };
  body: string;
  mentions: Mention[];
  createdAt: Date;
  editedAt: Date | null;
};
/** Where a thread is pinned. With a node, `nodeX` and `nodeY` are in the node's own coordinates. */
export type CommentPlace = {
  pageId: string;
  x: number;
  y: number;
  nodeId?: string | null | undefined;
  nodeX?: number | null | undefined;
  nodeY?: number | null | undefined;
};
export type ThreadView = {
  id: string;
  pageId: string;
  nodeId: string | null;
  x: number;
  y: number;
  nodeX: number | null;
  nodeY: number | null;
  revision: number;
  resolved: boolean;
  createdAt: Date;
  comments: CommentView[];
};
export type NotificationView = {
  id: string;
  kind: 'mention' | 'reply';
  fileId: string;
  fileName: string;
  threadId: string;
  actor: { id: string; name: string };
  text: string;
  createdAt: Date;
  read: boolean;
};
export type Actor = { id: string; isAdmin: boolean };
export type CommentInput = { body: string; mentions: readonly string[] };
export type CommentFailure = 'not_found' | 'forbidden';
export class CommentError extends Error {
  constructor(readonly code: CommentFailure) {
    super(code);
  }
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
const EXCERPT_LENGTH = 140;
const MAX_NOTIFICATIONS = 50;

/** Who else hears about a change, next to the people who have the file open. */
export type Change = { thread: ThreadView; notified: string[] };

export class CommentService {
  constructor(private readonly db: Database) {}

  /** Everyone who can be mentioned. */
  async people(): Promise<{ id: string; name: string }[]> {
    return this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.disabled, false))
      .orderBy(asc(users.name));
  }

  async list(fileId: string): Promise<ThreadView[]> {
    return this.views(this.db, eq(commentThreads.fileId, fileId));
  }

  async start(fileId: string, actor: Actor, place: CommentPlace, input: CommentInput): Promise<Change> {
    return this.db.transaction(async (tx) => {
      const { nodeId = null, nodeX = null, nodeY = null, pageId, x, y } = place;
      const [thread] = await tx
        .insert(commentThreads)
        .values({ fileId, pageId, x, y, nodeId, nodeX, nodeY })
        .returning({ id: commentThreads.id });
      return this.add(tx, thread!.id, actor, input, []);
    });
  }

  async reply(fileId: string, threadId: string, actor: Actor, input: CommentInput): Promise<Change> {
    return this.db.transaction(async (tx) => {
      await this.touch(tx, fileId, threadId);
      const earlier = await tx
        .selectDistinct({ id: comments.authorId })
        .from(comments)
        .where(eq(comments.threadId, threadId));
      return this.add(tx, threadId, actor, input, earlier.map(({ id }) => id));
    });
  }

  async edit(
    fileId: string,
    threadId: string,
    commentId: string,
    actor: Actor,
    input: CommentInput,
  ): Promise<Change> {
    return this.db.transaction(async (tx) => {
      await this.touch(tx, fileId, threadId);
      const comment = await this.own(tx, threadId, commentId, actor);
      const mentions = await this.mentioned(tx, input);
      await tx
        .update(comments)
        .set({ body: input.body, mentions, editedAt: new Date() })
        .where(eq(comments.id, commentId));
      const known = new Set(comment.mentions.map(({ id }) => id));
      const added = mentions.map(({ id }) => id).filter((id) => !known.has(id));
      const notified = await this.notify(tx, commentId, comment.authorId, added, 'mention');
      return { thread: await this.view(tx, threadId), notified };
    });
  }

  /** Returns nothing when the thread went away with its last comment. */
  async remove(
    fileId: string,
    threadId: string,
    commentId: string,
    actor: Actor,
  ): Promise<ThreadView | undefined> {
    return this.db.transaction(async (tx) => {
      await this.touch(tx, fileId, threadId);
      await this.own(tx, threadId, commentId, actor);
      await tx.delete(comments).where(eq(comments.id, commentId));
      const thread = await this.view(tx, threadId);
      if (thread.comments.length > 0) return thread;
      await tx.delete(commentThreads).where(eq(commentThreads.id, threadId));
      return undefined;
    });
  }

  /** Deleting a whole thread must not take away what other people wrote. */
  async removeThread(fileId: string, threadId: string, actor: Actor): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.touch(tx, fileId, threadId);
      const authors = await tx
        .selectDistinct({ id: comments.authorId })
        .from(comments)
        .where(eq(comments.threadId, threadId));
      if (!actor.isAdmin && authors.some(({ id }) => id !== actor.id)) throw new CommentError('forbidden');
      await tx.delete(commentThreads).where(eq(commentThreads.id, threadId));
    });
  }

  async change(
    fileId: string,
    threadId: string,
    actor: Actor,
    { resolved, place }: { resolved?: boolean | undefined; place?: CommentPlace | undefined },
  ): Promise<ThreadView> {
    return this.db.transaction(async (tx) => {
      await this.touch(tx, fileId, threadId);
      const changes = {
        ...(resolved === undefined
          ? {}
          : { resolvedAt: resolved ? new Date() : null, resolvedBy: resolved ? actor.id : null }),
        ...(place ? { pageId: place.pageId, x: place.x, y: place.y } : {}),
      };
      if (Object.keys(changes).length > 0)
        await tx.update(commentThreads).set(changes).where(eq(commentThreads.id, threadId));
      return this.view(tx, threadId);
    });
  }

  // ---- Notifications

  async notificationsFor(userId: string): Promise<NotificationView[]> {
    const rows = await this.db
      .select({
        id: notifications.id,
        kind: notifications.kind,
        fileId: files.id,
        fileName: files.name,
        threadId: comments.threadId,
        actorId: users.id,
        actorName: users.name,
        body: comments.body,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .innerJoin(comments, eq(comments.id, notifications.commentId))
      .innerJoin(commentThreads, eq(commentThreads.id, comments.threadId))
      .innerJoin(files, eq(files.id, commentThreads.fileId))
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(MAX_NOTIFICATIONS);
    return rows.map(({ actorId, actorName, body, readAt, ...row }) => ({
      ...row,
      actor: { id: actorId, name: actorName },
      text: body.length > EXCERPT_LENGTH ? `${body.slice(0, EXCERPT_LENGTH)}…` : body,
      read: readAt !== null,
    }));
  }

  /** Marks the notifications of one thread as read, or all of them. */
  async markRead(userId: string, threadId?: string): Promise<void> {
    const inThread = threadId
      ? inArray(
          notifications.commentId,
          this.db.select({ id: comments.id }).from(comments).where(eq(comments.threadId, threadId)),
        )
      : undefined;
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), inThread));
  }

  // ---- Helpers

  private async add(
    tx: Transaction,
    threadId: string,
    actor: Actor,
    input: CommentInput,
    earlier: readonly string[],
  ): Promise<Change> {
    const mentions = await this.mentioned(tx, input);
    // `now()` is when the transaction began, which can be before a reply that was stored first.
    const [comment] = await tx
      .insert(comments)
      .values({ threadId, authorId: actor.id, body: input.body, mentions, createdAt: sql`clock_timestamp()` })
      .returning({ id: comments.id });
    const named = mentions.map(({ id }) => id);
    const others = earlier.filter((id) => !named.includes(id));
    const notified = [
      ...(await this.notify(tx, comment!.id, actor.id, named, 'mention')),
      ...(await this.notify(tx, comment!.id, actor.id, others, 'reply')),
    ];
    return { thread: await this.view(tx, threadId), notified };
  }

  private async notify(
    tx: Transaction,
    commentId: string,
    actorId: string,
    userIds: readonly string[],
    kind: 'mention' | 'reply',
  ): Promise<string[]> {
    const others = userIds.filter((id) => id !== actorId);
    if (others.length === 0) return [];
    const rows = await tx
      .insert(notifications)
      .values(others.map((userId) => ({ userId, commentId, kind })))
      .onConflictDoNothing()
      .returning({ userId: notifications.userId });
    return rows.map(({ userId }) => userId);
  }

  /** The people that a comment names. An id alone is not enough; the name has to be in the text. */
  private async mentioned(tx: Transaction, { body, mentions }: CommentInput): Promise<Mention[]> {
    if (mentions.length === 0) return [];
    const found = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(inArray(users.id, [...new Set(mentions)]), eq(users.disabled, false)));
    return found.filter(({ name }) => body.includes(`@${name}`));
  }

  /** Locks the thread, so that changes made at the same time get different revisions. */
  private async touch(tx: Transaction, fileId: string, threadId: string): Promise<void> {
    const rows = await tx
      .update(commentThreads)
      .set({ revision: sql`${commentThreads.revision} + 1` })
      .where(and(eq(commentThreads.id, threadId), eq(commentThreads.fileId, fileId)))
      .returning({ id: commentThreads.id });
    if (rows.length === 0) throw new CommentError('not_found');
  }

  private async own(tx: Transaction, threadId: string, commentId: string, actor: Actor) {
    const [comment] = await tx
      .select()
      .from(comments)
      .where(and(eq(comments.id, commentId), eq(comments.threadId, threadId)));
    if (!comment) throw new CommentError('not_found');
    if (comment.authorId !== actor.id && !actor.isAdmin) throw new CommentError('forbidden');
    return comment;
  }

  private async view(tx: Transaction, threadId: string): Promise<ThreadView> {
    return (await this.views(tx, eq(commentThreads.id, threadId)))[0]!;
  }

  private async views(
    db: Database | Transaction,
    which: ReturnType<typeof eq>,
  ): Promise<ThreadView[]> {
    const threads = await db.select().from(commentThreads).where(which).orderBy(asc(commentThreads.createdAt));
    if (threads.length === 0) return [];
    const rows = await db
      .select({ comment: comments, name: users.name })
      .from(comments)
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(inArray(comments.threadId, threads.map(({ id }) => id)))
      .orderBy(asc(comments.createdAt), asc(comments.id));
    const byThread = new Map<string, CommentView[]>(threads.map(({ id }) => [id, []]));
    for (const { comment, name } of rows) {
      const { id, authorId, body, mentions, createdAt, editedAt } = comment;
      byThread
        .get(comment.threadId)!
        .push({ id, author: { id: authorId, name }, body, mentions, createdAt, editedAt });
    }
    return threads.map(({ id, pageId, nodeId, x, y, nodeX, nodeY, revision, resolvedAt, createdAt }) => ({
      ...{ id, pageId, nodeId, x, y, nodeX, nodeY, revision, createdAt },
      resolved: resolvedAt !== null,
      comments: byThread.get(id)!,
    }));
  }
}
