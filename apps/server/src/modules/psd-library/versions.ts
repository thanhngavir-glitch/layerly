import { and, desc, eq, isNull, inArray, notExists, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { users } from '../../db/schema.js';
import { StorageError } from '../../storage/index.js';
import { assertMay, NotAllowedError } from '../permissions/index.js';
import { runWorker, type WorkerLimits } from './run-worker.js';
import type { PsdStorage } from './storage.js';
import {
  psdAssets,
  psdCommentThreads,
  psdLayers,
  psdVersions,
  type PsdAsset,
  type PsdVersion,
  type VersionSource,
} from './tables.js';

export type VersionLimits = {
  /** How many versions of a file stay. */
  keep: number;
  /** How long a version stays, however few there are. */
  days: number;
};
export type NewVersion = {
  hash: string;
  size: number;
  userId: string;
  source: VersionSource;
  restoredFrom?: number;
};
/** What a computer knows about a file it sends. */
export type Basis = {
  /** The version it had in common with the library before. */
  base: string;
  /** Versions the app has written over, which Photoshop may still have had open. */
  older: readonly string[];
};
export type SavedVersion = {
  asset: PsdAsset;
  version: PsdVersion;
  /** False when nothing had to be stored. */
  isNew: boolean;
};
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const DAY_MS = 86_400_000;
/** Even in a busy hour, whoever loses something has until tomorrow to notice. */
const SAFE_MS = DAY_MS;

/** The content was removed since it was uploaded. Sending it once more helps. */
export class MissingContentError extends Error {}
/** Somebody else was faster. */
export class ChangedMeanwhileError extends Error {}

export type VersionsOptions = {
  db: Database;
  storage: PsdStorage;
  limits: WorkerLimits;
  versions: VersionLimits;
  log: { error: (...args: any[]) => void };
};

/** All versions of the files in the library. The newest accepted one is what everybody sees. */
export class PsdVersions {
  private readonly db: Database;
  private lastComparison: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: VersionsOptions) {
    this.db = options.db;
  }

  async list(assetId: string): Promise<PsdVersion[]> {
    return this.db
      .select()
      .from(psdVersions)
      .where(eq(psdVersions.assetId, assetId))
      .orderBy(desc(psdVersions.number));
  }

  async get(assetId: string, id: string): Promise<PsdVersion | undefined> {
    const rows = await this.db
      .select()
      .from(psdVersions)
      .where(and(eq(psdVersions.assetId, assetId), eq(psdVersions.id, id)));
    return rows[0];
  }

  /**
   * Runs a change that refers to stored content. It cannot be cleaned up in the meantime. Large
   * files take a while to arrive, so whether this person may still save them is asked again here,
   * and their role stays as it is until the change is stored.
   */
  async withContent<T>(
    { hash, userId }: { hash: string; userId: string },
    change: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      await lock(tx, hash);
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('share');
      if (!user) throw new NotAllowedError('writeLibrary');
      assertMay(user, 'writeLibrary');
      const { objects } = this.options.storage;
      if (!(await objects.head(this.options.storage.original(hash))))
        throw new MissingContentError('Upload the file first.');
      return change(tx);
    });
  }

  /**
   * Adds a version. It becomes the one everybody sees, unless it was not made from the current
   * one. Then it is kept as well, and people decide.
   */
  async save(assetId: string, file: NewVersion, basis?: Basis): Promise<SavedVersion | undefined> {
    const isBuiltOn = !basis || (await this.isMadeFrom(file.hash, basis));
    return this.withContent(file, async (tx) => {
      const [asset] = await tx
        .select()
        .from(psdAssets)
        .where(eq(psdAssets.id, assetId))
        .for('update');
      if (!asset || asset.deletedAt) return undefined;
      const versions = await tx
        .select()
        .from(psdVersions)
        .where(eq(psdVersions.assetId, assetId))
        .orderBy(desc(psdVersions.number));
      const known = (isMeant: (version: PsdVersion) => boolean) => {
        const version = versions.find(isMeant);
        return version && { asset, version, isNew: false };
      };
      if (file.hash === asset.hash) return known(({ number }) => number === asset.version);
      const isConflict = basis !== undefined && !(isBuiltOn && basis.base === asset.hash);
      if (isConflict && file.source === 'restore') throw new ChangedMeanwhileError();
      const again = isConflict && known((old) => old.isConflict && old.hash === file.hash);
      if (again) return again;

      const { userId, ...content } = file;
      const number = (versions[0]?.number ?? 0) + 1;
      const [version] = await tx
        .insert(psdVersions)
        .values({ ...content, assetId, number, isConflict, createdBy: userId })
        .returning();
      if (isConflict) return { asset, version: version!, isNew: true };
      await tx.delete(psdLayers).where(eq(psdLayers.assetId, assetId));
      const [changed] = await tx
        .update(psdAssets)
        .set({
          hash: file.hash,
          size: file.size,
          version: number,
          uploadedBy: userId,
          status: 'queued',
          error: null,
          attempts: 0,
          width: null,
          height: null,
          layerCount: null,
          groupCount: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(psdAssets.id, assetId))
        .returning();
      return { asset: changed!, version: version!, isNew: true };
    });
  }

  /** Makes an earlier version the newest one again. Nothing in between is lost. */
  async restore(
    { id, hash }: PsdAsset,
    { number, ...version }: PsdVersion,
    userId: string,
  ): Promise<SavedVersion | undefined> {
    const file: NewVersion = {
      hash: version.hash,
      size: version.size,
      userId,
      source: 'restore',
      restoredFrom: number,
    };
    return this.save(id, file, { base: hash, older: [] });
  }

  /**
   * Forgets old versions, of one file or of all. The current one stays, those that a linked
   * computer still has, and those with comments that are not resolved. Returns how many went.
   */
  async prune(assetId?: string): Promise<number> {
    const { keep, days } = this.options.versions;
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    const isMeant = assetId ? sql`v.asset_id = ${assetId}` : sql`true`;
    const old = sql`
      SELECT v.id
      FROM psd_versions v
      JOIN psd_assets a ON a.id = v.asset_id
      JOIN (
        SELECT id, row_number() OVER (PARTITION BY asset_id ORDER BY number DESC) AS place
        FROM psd_versions
      ) r ON r.id = v.id
      WHERE v.number <> a.version AND ${isMeant}
        AND (v.created_at < ${ago(days * DAY_MS)}
          OR (r.place > ${keep} AND v.created_at < ${ago(SAFE_MS)}))
        AND NOT EXISTS (
          SELECT 1 FROM psd_links l
          WHERE l.asset_id = v.asset_id AND l.hash = v.hash AND l.seen_at > ${ago(days * DAY_MS)}
        )
        AND NOT EXISTS (
          SELECT 1 FROM psd_comment_threads t WHERE t.version_id = v.id AND t.resolved_at IS NULL
        )
      ORDER BY v.id
      FOR UPDATE OF v`;
    const gone = await this.db.transaction(async (tx) => {
      const ids = [...(await tx.execute<{ id: string }>(old))].map(({ id }) => id);
      if (ids.length === 0) return [];
      // Nobody can comment on these any more, but somebody may have done it just before.
      const isOpen = and(
        eq(psdCommentThreads.versionId, psdVersions.id),
        isNull(psdCommentThreads.resolvedAt),
      );
      return tx
        .delete(psdVersions)
        .where(
          and(
            inArray(psdVersions.id, ids),
            notExists(tx.select({ id: psdCommentThreads.id }).from(psdCommentThreads).where(isOpen)),
          ),
        )
        .returning({ hash: psdVersions.hash });
    });
    const hashes = gone.map(({ hash }) => hash);
    await this.removeUnused(hashes);
    return hashes.length;
  }

  /** Removes content that no file and no version refers to any more. Returns how many went. */
  async removeUnused(hashes: Iterable<string>): Promise<number> {
    let count = 0;
    for (const hash of new Set(hashes))
      count += await this.db.transaction(async (tx) => {
        await lock(tx, hash);
        const uses =
          (await tx.$count(psdAssets, eq(psdAssets.hash, hash))) +
          (await tx.$count(psdVersions, eq(psdVersions.hash, hash)));
        if (uses > 0) return 0;
        await this.options.storage.removeEverything(hash);
        return 1;
      });
    return count;
  }

  /**
   * Whether somebody had the current version open when they saved this file. Only where the app
   * has written over a file can Photoshop still have had the one before.
   */
  private async isMadeFrom(saved: string, { base, older }: Basis): Promise<boolean> {
    const others = [...new Set(older)].filter((hash) => hash !== base);
    if (others.includes(saved)) return false;
    if (others.length === 0) return true;
    const compare = async () => {
      const files = await this.options.storage.openOriginals([saved, base, ...others]);
      if (!files) return false;
      const { path: folder, release } = files;
      const task = { type: 'origin', folder, saved, current: base, older: others } as const;
      try {
        return (await runWorker(task, this.options.limits)).isCurrent;
      } finally {
        await release();
      }
    };
    // One at a time, because the files are large.
    const work = this.lastComparison.then(compare).catch((error: unknown) => {
      if (error instanceof StorageError) throw error;
      // Asking once too often is better than losing the work of somebody.
      this.options.log.error({ event: 'psd_origin_unknown', error: String(error) });
      return false;
    });
    this.lastComparison = work.catch(() => undefined);
    return work;
  }
}

/** Held until the end of the transaction, also against other processes of the app. */
const lock = (tx: Transaction, hash: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${hash}, 0))`);
