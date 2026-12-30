import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { users } from '../../db/schema.js';
import { isInSight, projects } from '../projects/index.js';
import {
  psdAssets,
  psdEdits,
  psdLinks,
  psdNotices,
  psdPastContents,
  psdVersions,
  type NoticeKind,
  type PsdAsset,
  type PsdVersion,
} from './tables.js';

export type Person = { id: string; name: string };
export type Editor = Person & { since: Date };
export type LinkReport = { id: string; psdId: string; hash: string | null };
/** A linked file as the library sees it. */
export type LinkedPsd = {
  asset: PsdAsset;
  folder: string;
  versionId: string;
  /** Whether what the computer has is in the history, or was before it was deleted. */
  isKnown: boolean;
};
export type Notice = {
  kind: NoticeKind;
  psd: { id: string; projectId: string; name: string };
  version: { id: string; number: number };
  actor: Person | null;
  createdAt: Date;
  read: boolean;
};
const MAX_NOTICES = 30;
/** Files in folders that nobody sees are gone as well. */
export const isThere = and(isNull(psdAssets.deletedAt), isInSight(psdAssets.projectId));

/** Who works on which file, who follows it, and what they should hear about it. */
export class PsdTeam {
  constructor(
    private readonly db: Database,
    private readonly editMs: number,
  ) {}

  async names(ids: Iterable<string | null>): Promise<Map<string, Person>> {
    const wanted = [...new Set(ids)].filter((id) => id !== null);
    if (wanted.length === 0) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, wanted));
    return new Map(rows.map((person) => [person.id, person]));
  }

  // ---- Editing

  async startEditing(assetId: string, userId: string): Promise<void> {
    const now = new Date();
    await this.db
      .insert(psdEdits)
      .values({ assetId, userId, startedAt: now, activeAt: now })
      .onConflictDoUpdate({
        target: [psdEdits.assetId, psdEdits.userId],
        set: { activeAt: now },
      });
  }

  /** Somebody who saves goes on working, if they said that they do. */
  async stillEditing(assetId: string, userId: string): Promise<void> {
    await this.db.update(psdEdits).set({ activeAt: new Date() }).where(isEdit(assetId, userId));
  }

  async stopEditing(assetId: string, userId: string): Promise<void> {
    await this.db.delete(psdEdits).where(isEdit(assetId, userId));
  }

  /** These two return the folders in which something changed. */
  async stopAllEditing(userId: string): Promise<Set<string>> {
    return this.endEdits(eq(psdEdits.userId, userId));
  }

  async endIdleEdits(): Promise<Set<string>> {
    return this.endEdits(lt(psdEdits.activeAt, new Date(Date.now() - this.editMs)));
  }

  private async endEdits(which: SQL): Promise<Set<string>> {
    const ended = await this.db
      .delete(psdEdits)
      .where(which)
      .returning({ assetId: psdEdits.assetId });
    if (ended.length === 0) return new Set();
    const rows = await this.db
      .selectDistinct({ projectId: psdAssets.projectId })
      .from(psdAssets)
      .where(inArray(psdAssets.id, ended.map(({ assetId }) => assetId)));
    return new Set(rows.map(({ projectId }) => projectId));
  }

  async editors(assetIds: readonly string[]): Promise<Map<string, Editor[]>> {
    const found = new Map<string, Editor[]>();
    if (assetIds.length === 0) return found;
    const rows = await this.db
      .select({
        assetId: psdEdits.assetId,
        id: users.id,
        name: users.name,
        since: psdEdits.startedAt,
      })
      .from(psdEdits)
      .innerJoin(users, eq(users.id, psdEdits.userId))
      .where(inArray(psdEdits.assetId, [...assetIds]))
      .orderBy(asc(psdEdits.startedAt));
    for (const { assetId, ...editor } of rows)
      found.set(assetId, [...(found.get(assetId) ?? []), editor]);
    return found;
  }

  // ---- Files on computers

  /**
   * Remembers what a computer has and tells what the library has. Files that are gone are left
   * out of the answer.
   */
  async follow(
    userId: string,
    links: readonly LinkReport[],
    mayFollow: (asset: PsdAsset) => boolean,
  ): Promise<Map<string, LinkedPsd>> {
    if (links.length === 0) return new Map();
    const rows = await this.db
      .select({ asset: psdAssets, folder: projects.name, versionId: psdVersions.id })
      .from(psdAssets)
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .innerJoin(
        psdVersions,
        and(eq(psdVersions.assetId, psdAssets.id), eq(psdVersions.number, psdAssets.version)),
      )
      .where(and(isThere, inArray(psdAssets.id, [...new Set(links.map(({ psdId }) => psdId))])));
    const there = new Map(
      rows.filter(({ asset }) => mayFollow(asset)).map((row) => [row.asset.id, row]),
    );
    const followed = links.filter(({ psdId }) => there.has(psdId));
    if (followed.length === 0) return new Map();
    const seenAt = new Date();
    await this.db
      .insert(psdLinks)
      .values(followed.map(({ id, psdId, hash }) => ({ id, userId, assetId: psdId, hash, seenAt })))
      .onConflictDoUpdate({
        target: psdLinks.id,
        set: { assetId: sql`excluded.asset_id`, hash: sql`excluded.hash`, seenAt },
        setWhere: eq(psdLinks.userId, userId),
      });
    const knownIn = (table: typeof psdVersions | typeof psdPastContents) =>
      this.db
        .select({ assetId: table.assetId, hash: table.hash })
        .from(table)
        .where(
          or(
            ...followed.flatMap(({ psdId, hash }) =>
              hash ? [and(eq(table.assetId, psdId), eq(table.hash, hash))] : [],
            ),
            sql`false`,
          ),
        );
    const known = [...(await knownIn(psdVersions)), ...(await knownIn(psdPastContents))];
    const isKnown = new Set(known.map(({ assetId, hash }) => `${assetId} ${hash}`));
    return new Map(
      followed.map(({ id, psdId, hash }) => [
        id,
        { ...there.get(psdId)!, isKnown: isKnown.has(`${psdId} ${hash}`) },
      ]),
    );
  }

  async unfollow(userId: string, linkId: string): Promise<void> {
    await this.db
      .delete(psdLinks)
      .where(and(eq(psdLinks.id, linkId), eq(psdLinks.userId, userId)));
  }

  /** The files somebody linked before, on any computer and at any address of the app. */
  async followedBy(userId: string): Promise<{ asset: PsdAsset; folder: string }[]> {
    return this.db
      .selectDistinctOn([psdAssets.id], { asset: psdAssets, folder: projects.name })
      .from(psdLinks)
      .innerJoin(psdAssets, eq(psdAssets.id, psdLinks.assetId))
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .where(and(eq(psdLinks.userId, userId), isThere));
  }

  /** Files of the library that have one of these names, or had one of these contents. */
  async candidates(
    names: readonly string[],
    hashes: readonly string[],
  ): Promise<{ asset: PsdAsset; folder: string; hashes: string[] }[]> {
    if (names.length === 0) return [];
    const hadOne = (table: typeof psdVersions | typeof psdPastContents) =>
      inArray(
        psdAssets.id,
        this.db
          .select({ id: table.assetId })
          .from(table)
          .where(inArray(table.hash, [...hashes, ''])),
      );
    const isMatch = or(
      inArray(psdAssets.name, [...names]),
      hadOne(psdVersions),
      hadOne(psdPastContents),
    );
    return this.db
      .select({
        asset: psdAssets,
        folder: projects.name,
        hashes: sql<string[]>`array_agg(${psdVersions.hash}) || ARRAY(
          SELECT past.hash FROM ${psdPastContents} past WHERE past.asset_id = ${psdAssets.id}
        )`,
      })
      .from(psdAssets)
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .innerJoin(psdVersions, eq(psdVersions.assetId, psdAssets.id))
      .where(and(isThere, isMatch))
      .groupBy(psdAssets.id, projects.name);
  }

  // ---- News

  /** A conflict concerns both people. A new version concerns everybody who has the file. */
  async notify(asset: PsdAsset, version: PsdVersion): Promise<void> {
    const author = version.createdBy;
    const kind: NoticeKind = version.isConflict ? 'conflict' : 'version';
    let people: (string | null)[];
    if (version.isConflict) people = [asset.uploadedBy, author];
    else {
      const rows = await this.db
        .selectDistinct({ userId: psdLinks.userId })
        .from(psdLinks)
        .where(and(eq(psdLinks.assetId, asset.id), author ? ne(psdLinks.userId, author) : undefined));
      people = rows.map(({ userId }) => userId);
    }
    const values = [...new Set(people)].flatMap((userId) =>
      userId ? [{ userId, assetId: asset.id, kind, versionId: version.id }] : [],
    );
    if (values.length === 0) return;
    await this.db
      .insert(psdNotices)
      .values(values)
      .onConflictDoUpdate({
        target: [psdNotices.userId, psdNotices.assetId, psdNotices.kind],
        set: { versionId: version.id, createdAt: new Date(), readAt: null },
      });
  }

  async noticesFor(userId: string): Promise<Notice[]> {
    const rows = await this.db
      .select({ notice: psdNotices, asset: psdAssets, version: psdVersions, actor: users })
      .from(psdNotices)
      .innerJoin(psdAssets, eq(psdAssets.id, psdNotices.assetId))
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .innerJoin(psdVersions, eq(psdVersions.id, psdNotices.versionId))
      .leftJoin(users, eq(users.id, psdVersions.createdBy))
      .where(and(eq(psdNotices.userId, userId), isThere))
      .orderBy(desc(psdNotices.createdAt))
      .limit(MAX_NOTICES);
    return rows.map(({ notice, asset, version, actor }) => ({
      kind: notice.kind,
      psd: { id: asset.id, projectId: asset.projectId, name: asset.name },
      version: { id: version.id, number: version.number },
      actor: actor && { id: actor.id, name: actor.name },
      createdAt: notice.createdAt,
      read: notice.readAt !== null,
    }));
  }

  async markNoticesRead(userId: string): Promise<void> {
    await this.db
      .update(psdNotices)
      .set({ readAt: new Date() })
      .where(and(eq(psdNotices.userId, userId), isNull(psdNotices.readAt)));
  }
}

const isEdit = (assetId: string, userId: string) =>
  and(eq(psdEdits.assetId, assetId), eq(psdEdits.userId, userId));
