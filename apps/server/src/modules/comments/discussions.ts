import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type {
  CommentNoticeKind,
  CommentNoticesTable,
  CommentsTable,
  Mention,
} from '../../db/comment-tables.js';
import type { Database } from '../../db/index.js';
import { users, type User } from '../../db/schema.js';
import { assertMay } from '../permissions/index.js';

export type CommentView = {
  id: string;
  author: { id: string; name: string };
  body: string;
  mentions: Mention[];
  createdAt: Date;
  editedAt: Date | null;
};
export type CommentInput = { body: string; mentions: readonly string[] };
/** The thread or the comment is not there. */
export class MissingCommentError extends Error {}
/** Who else hears about a change, next to the people who are looking at it. */
export type Change<View> = { thread: View; notified: string[] };
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const EXCERPT_LENGTH = 140;
export const excerpt = (body: string) =>
  body.length > EXCERPT_LENGTH ? `${body.slice(0, EXCERPT_LENGTH)}…` : body;

/**
 * What people write to each other in threads, and who hears of it. Where threads belong, how they
 * look and who may start one is up to each kind.
 */
export abstract class Discussions<View extends { comments: CommentView[] }> {
  constructor(
    protected readonly db: Database,
    private readonly tables: { comments: CommentsTable; notices: CommentNoticesTable },
  ) {}

  /** Makes changes to a thread wait for each other. Fails when the owner has no such thread. */
  protected abstract lock(tx: Transaction, ownerId: string, threadId: string): Promise<void>;
  protected abstract view(tx: Transaction, threadId: string): Promise<View>;
  protected abstract drop(tx: Transaction, threadId: string): Promise<void>;

  /** Everyone who can be mentioned. */
  async people(): Promise<{ id: string; name: string }[]> {
    return this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.disabled, false))
      .orderBy(asc(users.name));
  }

  async reply(
    ownerId: string,
    threadId: string,
    actor: User,
    input: CommentInput,
  ): Promise<Change<View>> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, ownerId, threadId);
      return this.add(tx, threadId, actor, input, 'reply', await this.participants(tx, threadId));
    });
  }

  async edit(
    ownerId: string,
    threadId: string,
    commentId: string,
    actor: User,
    input: CommentInput,
  ): Promise<Change<View>> {
    const { comments } = this.tables;
    return this.db.transaction(async (tx) => {
      await this.lock(tx, ownerId, threadId);
      const comment = await this.own(tx, threadId, commentId, actor, 'editAnyComment');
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
    ownerId: string,
    threadId: string,
    commentId: string,
    actor: User,
  ): Promise<View | undefined> {
    const { comments } = this.tables;
    return this.db.transaction(async (tx) => {
      await this.lock(tx, ownerId, threadId);
      await this.own(tx, threadId, commentId, actor, 'deleteAnyComment');
      await tx.delete(comments).where(eq(comments.id, commentId));
      const thread = await this.view(tx, threadId);
      if (thread.comments.length > 0) return thread;
      await this.drop(tx, threadId);
      return undefined;
    });
  }

  /** Deleting a whole thread must not take away what other people wrote. */
  async removeThread(ownerId: string, threadId: string, actor: User): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, ownerId, threadId);
      const authors = await this.authors(tx, threadId);
      if (authors.some((id) => id !== actor.id)) assertMay(actor, 'deleteAnyComment');
      await this.drop(tx, threadId);
    });
  }

  /** Marks what happened in one thread as read, or in all of them. */
  async markRead(userId: string, threadId?: string): Promise<void> {
    const { comments, notices } = this.tables;
    const inThread = threadId
      ? inArray(
          notices.commentId,
          this.db.select({ id: comments.id }).from(comments).where(eq(comments.threadId, threadId)),
        )
      : undefined;
    await this.db
      .update(notices)
      .set({ readAt: new Date() })
      .where(and(eq(notices.userId, userId), isNull(notices.readAt), inThread, this.isShownTo?.(userId)));
  }

  // ---- For each kind of thread

  /** Which news somebody can see at the moment. What they cannot see must stay unread. */
  protected isShownTo?(userId: string): SQL;

  /** Who hears of a reply without being named in it. */
  protected async participants(tx: Transaction, threadId: string): Promise<string[]> {
    return this.authors(tx, threadId);
  }

  /** Writes a comment and tells the people it names, and `others` for the reason `kind`. */
  protected async add(
    tx: Transaction,
    threadId: string,
    actor: User,
    input: CommentInput,
    kind: CommentNoticeKind,
    others: readonly string[],
  ): Promise<Change<View>> {
    const { comments } = this.tables;
    const mentions = await this.mentioned(tx, input);
    // `now()` is when the transaction began, which can be before a reply that was stored first.
    const [comment] = await tx
      .insert(comments)
      .values({ threadId, authorId: actor.id, body: input.body, mentions, createdAt: sql`clock_timestamp()` })
      .returning({ id: comments.id });
    const named = mentions.map(({ id }) => id);
    const rest = others.filter((id) => !named.includes(id));
    const notified = [
      ...(await this.notify(tx, comment!.id, actor.id, named, 'mention')),
      ...(await this.notify(tx, comment!.id, actor.id, rest, kind)),
    ];
    return { thread: await this.view(tx, threadId), notified };
  }

  /** The comments of each of these threads, the oldest first. */
  protected async commentsIn(
    db: Database | Transaction,
    threadIds: readonly string[],
  ): Promise<Map<string, CommentView[]>> {
    const { comments } = this.tables;
    const byThread = new Map<string, CommentView[]>(threadIds.map((id) => [id, []]));
    if (threadIds.length === 0) return byThread;
    const rows = await db
      .select({ comment: comments, name: users.name })
      .from(comments)
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(inArray(comments.threadId, [...threadIds]))
      .orderBy(asc(comments.createdAt), asc(comments.id));
    for (const { comment, name } of rows) {
      const { id, authorId, body, mentions, createdAt, editedAt } = comment;
      byThread
        .get(comment.threadId)!
        .push({ id, author: { id: authorId, name }, body, mentions, createdAt, editedAt });
    }
    return byThread;
  }

  // ---- Helpers

  private async authors(tx: Transaction, threadId: string): Promise<string[]> {
    const { comments } = this.tables;
    const rows = await tx
      .selectDistinct({ id: comments.authorId })
      .from(comments)
      .where(eq(comments.threadId, threadId));
    return rows.map(({ id }) => id);
  }

  private async notify(
    tx: Transaction,
    commentId: string,
    actorId: string,
    userIds: readonly string[],
    kind: CommentNoticeKind,
  ): Promise<string[]> {
    const { notices } = this.tables;
    const others = [...new Set(userIds)].filter((id) => id !== actorId);
    if (others.length === 0) return [];
    const rows = await tx
      .insert(notices)
      .values(others.map((userId) => ({ userId, commentId, kind })))
      .onConflictDoNothing()
      .returning({ userId: notices.userId });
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

  private async own(
    tx: Transaction,
    threadId: string,
    commentId: string,
    actor: User,
    needed: 'editAnyComment' | 'deleteAnyComment',
  ) {
    const { comments } = this.tables;
    const [comment] = await tx
      .select()
      .from(comments)
      .where(and(eq(comments.id, commentId), eq(comments.threadId, threadId)));
    if (!comment) throw new MissingCommentError();
    if (comment.authorId !== actor.id) assertMay(actor, needed);
    return comment;
  }
}
