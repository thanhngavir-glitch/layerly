import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { CommentNoticeKind } from '../../db/comment-tables.js';
import type { Database } from '../../db/index.js';
import { comments, commentThreads, files, notifications, users, type User } from '../../db/schema.js';
import { openableBy } from '../files/access.js';
import {
  MissingCommentError,
  Discussions,
  excerpt,
  type Change,
  type CommentInput,
  type CommentView,
  type Transaction,
} from './discussions.js';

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
  kind: CommentNoticeKind;
  fileId: string;
  fileName: string;
  threadId: string;
  actor: { id: string; name: string };
  text: string;
  createdAt: Date;
  read: boolean;
  /** Nobody has to look at it any more. */
  resolved: boolean;
};
const MAX_NOTIFICATIONS = 50;

/** The threads on the pages of design files. */
export class CommentService extends Discussions<ThreadView> {
  constructor(db: Database) {
    super(db, { comments, notices: notifications });
  }

  async list(fileId: string): Promise<ThreadView[]> {
    return this.views(this.db, eq(commentThreads.fileId, fileId));
  }

  async start(
    fileId: string,
    actor: User,
    place: CommentPlace,
    input: CommentInput,
  ): Promise<Change<ThreadView>> {
    return this.db.transaction(async (tx) => {
      const { nodeId = null, nodeX = null, nodeY = null, pageId, x, y } = place;
      const [thread] = await tx
        .insert(commentThreads)
        .values({ fileId, pageId, x, y, nodeId, nodeX, nodeY })
        .returning({ id: commentThreads.id });
      return this.add(tx, thread!.id, actor, input, 'reply', []);
    });
  }

  async change(
    fileId: string,
    threadId: string,
    actor: User,
    { resolved, place }: { resolved?: boolean | undefined; place?: CommentPlace | undefined },
  ): Promise<ThreadView> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, fileId, threadId);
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

  /** News about a private file of somebody else waits until the file is public again. */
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
        resolvedAt: commentThreads.resolvedAt,
      })
      .from(notifications)
      .innerJoin(comments, eq(comments.id, notifications.commentId))
      .innerJoin(commentThreads, eq(commentThreads.id, comments.threadId))
      .innerJoin(files, eq(files.id, commentThreads.fileId))
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(and(eq(notifications.userId, userId), openableBy(userId)))
      .orderBy(desc(notifications.createdAt))
      .limit(MAX_NOTIFICATIONS);
    return rows.map(({ actorId, actorName, body, readAt, resolvedAt, ...row }) => ({
      ...row,
      actor: { id: actorId, name: actorName },
      text: excerpt(body),
      read: readAt !== null,
      resolved: resolvedAt !== null,
    }));
  }

  protected override isShownTo(userId: string): SQL {
    const openable = this.db
      .select({ id: comments.id })
      .from(comments)
      .innerJoin(commentThreads, eq(commentThreads.id, comments.threadId))
      .innerJoin(files, eq(files.id, commentThreads.fileId))
      .where(openableBy(userId));
    return inArray(notifications.commentId, openable);
  }

  /** Changes made at the same time also get different revisions this way. */
  protected async lock(tx: Transaction, fileId: string, threadId: string): Promise<void> {
    const rows = await tx
      .update(commentThreads)
      .set({ revision: sql`${commentThreads.revision} + 1` })
      .where(and(eq(commentThreads.id, threadId), eq(commentThreads.fileId, fileId)))
      .returning({ id: commentThreads.id });
    if (rows.length === 0) throw new MissingCommentError();
  }

  protected async view(tx: Transaction, threadId: string): Promise<ThreadView> {
    return (await this.views(tx, eq(commentThreads.id, threadId)))[0]!;
  }

  protected async drop(tx: Transaction, threadId: string): Promise<void> {
    await tx.delete(commentThreads).where(eq(commentThreads.id, threadId));
  }

  private async views(
    db: Database | Transaction,
    which: ReturnType<typeof eq>,
  ): Promise<ThreadView[]> {
    const threads = await db.select().from(commentThreads).where(which).orderBy(asc(commentThreads.createdAt));
    const byThread = await this.commentsIn(db, threads.map(({ id }) => id));
    return threads.map(({ id, pageId, nodeId, x, y, nodeX, nodeY, revision, resolvedAt, createdAt }) => ({
      ...{ id, pageId, nodeId, x, y, nodeX, nodeY, revision, createdAt },
      resolved: resolvedAt !== null,
      comments: byThread.get(id)!,
    }));
  }
}
