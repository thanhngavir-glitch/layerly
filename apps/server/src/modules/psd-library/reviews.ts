import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { CommentNoticeKind } from '../../db/comment-tables.js';
import type { Database } from '../../db/index.js';
import { users, type User } from '../../db/schema.js';
import {
  MissingCommentError,
  Discussions,
  excerpt,
  type Change,
  type CommentInput,
  type CommentView,
  type Transaction,
} from '../comments/index.js';
import { projects } from '../projects/tables.js';
import {
  psdAssets,
  psdCommentNotices,
  psdCommentThreads,
  psdComments,
  psdVersions,
  type PsdAsset,
  type PsdVersion,
} from './tables.js';
import { isThere, type Person } from './team.js';

/** A place in the picture, as a share of its width and height. */
export type PicturePlace = { x: number; y: number };
export type PsdThread = {
  id: string;
  versionId: string;
  /** Both are empty when it is about the whole picture. */
  x: number | null;
  y: number | null;
  resolved: boolean;
  resolvedBy: Person | null;
  createdAt: Date;
  comments: CommentView[];
};
export type PsdCommentNotice = {
  id: string;
  kind: CommentNoticeKind;
  threadId: string;
  psd: { id: string; projectId: string; name: string };
  version: { id: string; number: number };
  actor: Person;
  text: string;
  createdAt: Date;
  read: boolean;
  /** Nobody has to look at it any more. */
  resolved: boolean;
};
export type SavedLately = {
  asset: PsdAsset;
  folder: string;
  version: PsdVersion;
  author: Person | null;
};
/** How many threads there are. */
export type ThreadCount = { open: number; resolved: number };
const MAX_NOTICES = 50;
const isOpen = isNull(psdCommentThreads.resolvedAt);

/**
 * What people say about versions of files. Nothing here touches a file or its versions, so no
 * computer that follows a file notices any of it.
 */
export class PsdReviews extends Discussions<PsdThread> {
  constructor(db: Database) {
    super(db, { comments: psdComments, notices: psdCommentNotices });
  }

  /** The threads of all versions of a file, the oldest first. */
  async list(assetId: string): Promise<PsdThread[]> {
    return this.views(this.db, eq(psdVersions.assetId, assetId));
  }

  /** The versions that threads can be about, and whether any of them has a place in the picture. */
  async versions(assetId: string) {
    const isPlaced = and(
      eq(psdCommentThreads.versionId, psdVersions.id),
      isNotNull(psdCommentThreads.x),
    );
    return this.db
      .select({
        id: psdVersions.id,
        number: psdVersions.number,
        isConflict: psdVersions.isConflict,
        hash: psdVersions.hash,
        placed: count(psdCommentThreads.id),
      })
      .from(psdVersions)
      .leftJoin(psdCommentThreads, isPlaced)
      .where(eq(psdVersions.assetId, assetId))
      .groupBy(psdVersions.id)
      .orderBy(desc(psdVersions.number));
  }

  /** Tells whoever saved the version. */
  async start(
    assetId: string,
    versionId: string,
    actor: User,
    place: PicturePlace | undefined,
    input: CommentInput,
  ): Promise<Change<PsdThread>> {
    return this.db.transaction(async (tx) => {
      const [version] = await tx
        .select({ createdBy: psdVersions.createdBy })
        .from(psdVersions)
        .where(and(eq(psdVersions.id, versionId), eq(psdVersions.assetId, assetId)))
        .for('key share');
      if (!version) throw new MissingCommentError();
      const [thread] = await tx
        .insert(psdCommentThreads)
        .values({ versionId, ...place })
        .returning({ id: psdCommentThreads.id });
      const saver = version.createdBy ? [version.createdBy] : [];
      return this.add(tx, thread!.id, actor, input, 'comment', saver);
    });
  }

  async resolve(
    assetId: string,
    threadId: string,
    actor: User,
    resolved: boolean,
  ): Promise<PsdThread> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, assetId, threadId);
      // Whoever was first is the one who resolved it.
      if ((await this.view(tx, threadId)).resolved !== resolved)
        await tx
          .update(psdCommentThreads)
          .set({ resolvedAt: resolved ? new Date() : null, resolvedBy: resolved ? actor.id : null })
          .where(eq(psdCommentThreads.id, threadId));
      return this.view(tx, threadId);
    });
  }

  async noticesFor(userId: string): Promise<PsdCommentNotice[]> {
    const rows = await this.db
      .select({
        notice: psdCommentNotices,
        comment: psdComments,
        resolvedAt: psdCommentThreads.resolvedAt,
        asset: psdAssets,
        version: psdVersions,
        actor: { id: users.id, name: users.name },
      })
      .from(psdCommentNotices)
      .innerJoin(psdComments, eq(psdComments.id, psdCommentNotices.commentId))
      .innerJoin(psdCommentThreads, eq(psdCommentThreads.id, psdComments.threadId))
      .innerJoin(psdVersions, eq(psdVersions.id, psdCommentThreads.versionId))
      .innerJoin(psdAssets, eq(psdAssets.id, psdVersions.assetId))
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .innerJoin(users, eq(users.id, psdComments.authorId))
      .where(and(eq(psdCommentNotices.userId, userId), isThere))
      .orderBy(desc(psdCommentNotices.createdAt))
      .limit(MAX_NOTICES);
    return rows.map(({ notice, comment, resolvedAt, asset, version, actor }) => ({
      id: notice.id,
      kind: notice.kind,
      threadId: comment.threadId,
      psd: { id: asset.id, projectId: asset.projectId, name: asset.name },
      version: { id: version.id, number: version.number },
      actor,
      text: excerpt(comment.body),
      createdAt: notice.createdAt,
      read: notice.readAt !== null,
      resolved: resolvedAt !== null,
    }));
  }

  // ---- What is left to do

  /** How many threads of these files are not resolved. Files without any are left out. */
  async openInFiles(assetIds: readonly string[]): Promise<Map<string, number>> {
    const counts = await this.count(psdVersions.assetId, assetIds);
    return new Map([...counts].flatMap(([id, { open }]) => (open > 0 ? [[id, open]] : [])));
  }

  /** Versions that nobody wrote about are left out. */
  async countInVersions(versionIds: readonly string[]): Promise<Map<string, ThreadCount>> {
    return this.count(psdVersions.id, versionIds);
  }

  // ---- What was saved lately

  /** In the whole library, the latest first. */
  async savedLately(limit: number, onlyOpen: boolean): Promise<SavedLately[]> {
    const open = this.db
      .select({ id: psdCommentThreads.versionId })
      .from(psdCommentThreads)
      .where(isOpen);
    return this.db
      .select({
        asset: psdAssets,
        folder: projects.name,
        version: psdVersions,
        author: { id: users.id, name: users.name },
      })
      .from(psdVersions)
      .innerJoin(psdAssets, eq(psdAssets.id, psdVersions.assetId))
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .leftJoin(users, eq(users.id, psdVersions.createdBy))
      .where(and(isThere, onlyOpen ? inArray(psdVersions.id, open) : undefined))
      .orderBy(desc(psdVersions.createdAt), desc(psdVersions.number), desc(psdVersions.id))
      .limit(limit);
  }

  /** Somebody has seen everything that was saved until then. It never goes back in time. */
  async markSeen(userId: string, until: Date): Promise<void> {
    const seenAt = new Date(Math.min(until.getTime(), Date.now())).toISOString();
    await this.db
      .update(users)
      .set({ reviewsSeenAt: sql`greatest(${users.reviewsSeenAt}, ${seenAt}::timestamptz)` })
      .where(eq(users.id, userId));
  }

  // ---- What the discussions need to know

  /** The version comes first, as it does for the cleanup of old versions. */
  protected async lock(tx: Transaction, assetId: string, threadId: string): Promise<void> {
    const [version] = await tx
      .select({ id: psdVersions.id })
      .from(psdVersions)
      .innerJoin(psdCommentThreads, eq(psdCommentThreads.versionId, psdVersions.id))
      .where(and(eq(psdCommentThreads.id, threadId), eq(psdVersions.assetId, assetId)))
      .for('key share', { of: psdVersions });
    const [thread] = version
      ? await tx
          .select({ id: psdCommentThreads.id })
          .from(psdCommentThreads)
          .where(eq(psdCommentThreads.id, threadId))
          .for('update')
      : [];
    if (!thread) throw new MissingCommentError();
  }

  protected async view(tx: Transaction, threadId: string): Promise<PsdThread> {
    return (await this.views(tx, eq(psdCommentThreads.id, threadId)))[0]!;
  }

  protected async drop(tx: Transaction, threadId: string): Promise<void> {
    await tx.delete(psdCommentThreads).where(eq(psdCommentThreads.id, threadId));
  }

  /** Whoever saved the version hears of all that is said about it. */
  protected override async participants(tx: Transaction, threadId: string): Promise<string[]> {
    const savers = await tx
      .select({ id: psdVersions.createdBy })
      .from(psdVersions)
      .innerJoin(psdCommentThreads, eq(psdCommentThreads.versionId, psdVersions.id))
      .where(eq(psdCommentThreads.id, threadId));
    const authors = await super.participants(tx, threadId);
    return [...authors, ...savers.flatMap(({ id }) => id ?? [])];
  }

  // ---- Helpers

  private async views(db: Database | Transaction, which: SQL): Promise<PsdThread[]> {
    const rows = await db
      .select({ thread: psdCommentThreads, resolvedBy: { id: users.id, name: users.name } })
      .from(psdCommentThreads)
      .innerJoin(psdVersions, eq(psdVersions.id, psdCommentThreads.versionId))
      .leftJoin(users, eq(users.id, psdCommentThreads.resolvedBy))
      .where(which)
      .orderBy(asc(psdCommentThreads.createdAt), asc(psdCommentThreads.id));
    const byThread = await this.commentsIn(
      db,
      rows.map(({ thread }) => thread.id),
    );
    return rows.map(({ thread: { id, versionId, x, y, resolvedAt, createdAt }, resolvedBy }) => ({
      ...{ id, versionId, x, y, resolvedBy, createdAt },
      resolved: resolvedAt !== null,
      comments: byThread.get(id)!,
    }));
  }

  private async count(
    by: typeof psdVersions.id | typeof psdVersions.assetId,
    ids: readonly string[],
  ): Promise<Map<string, ThreadCount>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({ id: by, all: count(), resolved: count(psdCommentThreads.resolvedAt) })
      .from(psdCommentThreads)
      .innerJoin(psdVersions, eq(psdVersions.id, psdCommentThreads.versionId))
      .where(inArray(by, [...ids]))
      .groupBy(by);
    return new Map(rows.map(({ id, all, resolved }) => [id, { open: all - resolved, resolved }]));
  }
}
