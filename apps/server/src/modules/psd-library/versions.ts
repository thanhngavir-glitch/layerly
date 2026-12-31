import { join } from 'node:path';
import { and, desc, eq, isNotNull, isNull, inArray, ne, notExists, or, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { users } from '../../db/schema.js';
import { StorageError } from '../../storage/index.js';
import { assertMay, NotAllowedError, type Capability } from '../permissions/index.js';
import { planeLinks } from '../plane/tables.js';
import { isInSight } from '../projects/index.js';
import { psdDesigns } from '../psd-designs/tables.js';
import { runWorker, type WorkerLimits } from './run-worker.js';
import type { PsdStorage } from './storage.js';
import {
  psdAssets,
  psdCommentThreads,
  psdLayers,
  psdPastContents,
  psdUnusedContents,
  psdVersionLayers,
  psdVersions,
  type PsdAsset,
  type PsdVersion,
  type VersionSource,
} from './tables.js';
import type { StoredFingerprint } from './worker.js';

export type VersionLimits = {
  /** How many versions of a file stay. */
  keep: number;
  /** How long a version stays, however few there are. */
  days: number;
  /** How long the others stay after somebody picked one. */
  pickDays: number;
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
/** Where a file is in the library, for somebody who means the place and not the file. */
export type Place = Pick<PsdAsset, 'projectId' | 'name'>;
/** What picking a version would do right now. */
export type PickPlan = {
  /** The newest version there is, so that nothing is deleted that this plan does not show. */
  newestId: string;
  /** Brings the content back as a new version, because it is not the current one. */
  isRestored: boolean;
  /** Everything but the picked version, with those that are scheduled already. */
  others: PsdVersion[];
  /** When the last of them is gone. */
  expiresAt: Date;
  /** The size of the originals that nothing else uses. */
  freedBytes: number;
};
/** A file with old versions that wait until somebody picks one. */
export type WaitingFile = { assetId: string; versions: number; bytes: number };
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
  now?: () => Date;
  /** Everything about the layers of an original, as text. Nothing when it cannot be read. */
  layersOf: (hash: string) => Promise<string | undefined>;
};

/** All versions of the files in the library. The newest accepted one is what everybody sees. */
export class PsdVersions {
  private readonly db: Database;
  private readonly now: () => Date;
  private lastReading: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: VersionsOptions) {
    this.db = options.db;
    this.now = options.now ?? (() => new Date());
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

  async has(assetId: string, hash: string): Promise<boolean> {
    const isMeant = and(eq(psdVersions.assetId, assetId), eq(psdVersions.hash, hash));
    return (await this.db.$count(psdVersions, isMeant)) > 0;
  }

  /**
   * Runs a change that refers to stored content. It cannot be cleaned up in the meantime. Large
   * files take a while to arrive, so whether this person may still save them is asked again here,
   * and their role stays as it is until the change is stored.
   */
  async withContent<T>(
    { hash, userId }: { hash: string; userId: string },
    change: (tx: Transaction) => Promise<T>,
    needed: Capability = 'writeLibrary',
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      await lock(tx, hash);
      await assertStillMay(tx, userId, needed);
      const { objects } = this.options.storage;
      if (!(await objects.head(this.options.storage.original(hash))))
        throw new MissingContentError('Upload the file first.');
      return change(tx);
    });
  }

  /**
   * Adds a version. It becomes the one everybody sees, unless it was not made from the current
   * one. Then it is kept as well, and people decide. With a `place`, nothing is saved and nothing
   * is returned when the file is not there any more. Otherwise the version goes where the file is.
   */
  async save(
    assetId: string,
    file: NewVersion,
    basis?: Basis,
    place?: Place,
  ): Promise<SavedVersion | undefined> {
    const isBuiltOn = !basis || (await this.isMadeFrom(assetId, file.hash, basis));
    return this.withContent(file, async (tx) => {
      const found = await this.open(tx, assetId);
      if (!found) return undefined;
      const { asset, versions } = found;
      if (place && (asset.projectId !== place.projectId || asset.name !== place.name))
        return undefined;
      const known = (isMeant: (version: PsdVersion) => boolean) => {
        const version = versions.find(isMeant);
        return version && { asset, version, isNew: false };
      };
      if (file.hash === asset.hash) return known(({ number }) => number === asset.version);
      const isConflict = basis !== undefined && !(isBuiltOn && basis.base === asset.hash);
      if (isConflict && file.source === 'restore') throw new ChangedMeanwhileError();
      const again = isConflict && known((old) => old.isConflict && old.hash === file.hash);
      if (again) return again;

      return this.insert(tx, asset, versions, file, isConflict);
    });
  }

  /** The file with its versions, the newest first. Nobody else changes them until the end. */
  private async open(
    tx: Transaction,
    assetId: string,
  ): Promise<{ asset: PsdAsset; versions: PsdVersion[] } | undefined> {
    const [asset] = await tx
      .select()
      .from(psdAssets)
      .where(and(eq(psdAssets.id, assetId), isInSight(psdAssets.projectId)))
      .for('update');
    if (!asset || asset.deletedAt) return undefined;
    const versions = await tx
      .select()
      .from(psdVersions)
      .where(eq(psdVersions.assetId, assetId))
      .orderBy(desc(psdVersions.number));
    return { asset, versions };
  }

  private async insert(
    tx: Transaction,
    asset: PsdAsset,
    versions: readonly PsdVersion[],
    { userId, ...content }: NewVersion,
    isConflict: boolean,
  ): Promise<SavedVersion> {
    const { id: assetId } = asset;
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
        hash: content.hash,
        size: content.size,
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
  }

  /** Makes an earlier version the newest one again. Nothing in between is lost. */
  async restore(
    { id, hash }: PsdAsset,
    version: PsdVersion,
    userId: string,
  ): Promise<SavedVersion | undefined> {
    return this.save(id, broughtBack(version, userId), { base: hash, older: [] });
  }

  // ---- Picking one version

  async planPick(asset: PsdAsset, version: PsdVersion): Promise<PickPlan> {
    const versions = await this.list(asset.id);
    const isRestored = version.hash !== asset.hash;
    const others = versions.filter(({ number }) => isRestored || number !== asset.version);
    const sizes = new Map(others.map(({ hash, size }) => [hash, size]));
    sizes.delete(version.hash);
    const shared = await this.db
      .select({ hash: psdVersions.hash })
      .from(psdVersions)
      .where(and(inArray(psdVersions.hash, [...sizes.keys(), '']), ne(psdVersions.assetId, asset.id)));
    for (const { hash } of shared) sizes.delete(hash);
    return {
      newestId: versions[0]!.id,
      isRestored,
      others,
      expiresAt: this.pickedUntil(),
      freedBytes: [...sizes.values()].reduce((sum, size) => sum + size, 0),
    };
  }

  /**
   * Picks the version that counts, and lets all others go after some days, whatever is written
   * about them. It becomes the current one first if it is not. `newestId` is the newest version
   * this person has seen, because nothing else may be deleted.
   */
  async pick(
    { id: assetId }: PsdAsset,
    { id, hash }: PsdVersion,
    newestId: string,
    userId: string,
  ): Promise<SavedVersion | undefined> {
    const change = async (tx: Transaction) => {
      const found = await this.open(tx, assetId);
      const chosen = found?.versions.find((version) => version.id === id);
      if (!found || !chosen) return undefined;
      const { asset, versions } = found;
      if (versions[0]!.id !== newestId) throw new ChangedMeanwhileError();
      const current = versions.find(({ number }) => number === asset.version)!;
      const saved =
        chosen.hash === asset.hash
          ? { asset, version: current, isNew: false }
          : await this.insert(tx, asset, versions, broughtBack(chosen, userId), false);
      // In the same order as the cleanup, so that neither waits for the other forever.
      const all = eq(psdVersions.assetId, assetId);
      await tx.select({ id: psdVersions.id }).from(psdVersions).where(all).orderBy(psdVersions.id).for('update');
      const until = sql`coalesce(${psdVersions.expiresAt}, ${this.pickedUntil().toISOString()}::timestamptz)`;
      await tx
        .update(psdVersions)
        .set({ pickedAt: null, pickedBy: null, expiresAt: until })
        .where(and(all, ne(psdVersions.id, saved.version.id)));
      const [version] = await tx
        .update(psdVersions)
        .set({ pickedAt: this.now(), pickedBy: userId, expiresAt: null })
        .where(eq(psdVersions.id, saved.version.id))
        .returning();
      return { ...saved, version: version! };
    };
    return this.withContent({ hash, userId }, change, 'pickVersions');
  }

  /** Nothing is picked and nothing is scheduled any more. What is deleted stays deleted. */
  async unpick({ id: assetId }: PsdAsset, userId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await assertStillMay(tx, userId, 'pickVersions');
      const all = eq(psdVersions.assetId, assetId);
      await tx.select({ id: psdVersions.id }).from(psdVersions).where(all).orderBy(psdVersions.id).for('update');
      await tx.update(psdVersions).set({ pickedAt: null, pickedBy: null, expiresAt: null }).where(all);
    });
  }

  private pickedUntil(): Date {
    return new Date(this.now().getTime() + this.options.versions.pickDays * DAY_MS);
  }

  /** Files with versions that a pick would delete, those that take the most space first. */
  async waitingForPick(): Promise<WaitingFile[]> {
    return [
      ...(await this.db.execute<WaitingFile>(sql`
        SELECT asset_id AS "assetId", sum(versions)::int AS versions,
          coalesce(sum(size) FILTER (WHERE is_only_here), 0)::float8 AS bytes
        FROM (
          SELECT v.asset_id, v.hash, count(*) AS versions, max(v.size) AS size,
            bool_and(v.hash <> a.hash) AND NOT EXISTS (
              SELECT 1 FROM psd_versions o WHERE o.hash = v.hash AND o.asset_id <> v.asset_id
            ) AS is_only_here
          FROM psd_versions v
          JOIN psd_assets a ON a.id = v.asset_id
          WHERE v.number <> a.version AND v.expires_at IS NULL
            AND a.deleted_at IS NULL AND ${isInSight(sql`a.project_id`)}
          GROUP BY v.asset_id, v.hash
        ) contents
        GROUP BY asset_id
        ORDER BY bytes DESC, asset_id`)),
    ];
  }

  // ---- Cleaning up

  /**
   * Forgets old versions, of one file or of all, and returns how many went. The current one and
   * the picked one stay. Those that were there before a pick go when their time is over. All
   * others go when there are too many or they are too old, unless a linked computer still has
   * them or they have comments that are not resolved.
   */
  async prune(assetId?: string): Promise<number> {
    const { keep, days } = this.options.versions;
    const now = this.now();
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    const isMeant = assetId ? sql`v.asset_id = ${assetId}` : sql`true`;
    const old = sql`
      FROM psd_versions v
      JOIN psd_assets a ON a.id = v.asset_id
      JOIN (
        SELECT id, row_number() OVER (PARTITION BY asset_id ORDER BY number DESC) AS place
        FROM psd_versions
      ) r ON r.id = v.id
      WHERE v.number <> a.version AND v.picked_at IS NULL AND ${isMeant} AND (
        v.expires_at <= ${ago(0)}
        OR (v.expires_at IS NULL
          AND (v.created_at < ${ago(days * DAY_MS)}
            OR (r.place > ${keep} AND v.created_at < ${ago(SAFE_MS)}))
          AND NOT EXISTS (
            SELECT 1 FROM psd_links l
            WHERE l.asset_id = v.asset_id AND l.hash = v.hash AND l.seen_at > ${ago(days * DAY_MS)}
          )
          AND NOT EXISTS (
            SELECT 1 FROM psd_comment_threads t WHERE t.version_id = v.id AND t.resolved_at IS NULL
          ))
      )`;
    const fingerprints = await this.fingerprintsOf(
      await this.db.execute<{ hash: string }>(sql`
        SELECT DISTINCT v.hash ${old}
          AND EXISTS (SELECT 1 FROM psd_links l WHERE l.asset_id = v.asset_id)`),
    );
    const isTaken = this.mayBeTaken(ago(days * DAY_MS));
    const taken = new Map<string, string | undefined>();
    for (const { id, hash } of await this.db.execute<{ id: string; hash: string }>(
      sql`SELECT v.id, v.hash ${old} AND NOT v.is_conflict AND ${isTaken}`,
    ))
      taken.set(id, await this.options.layersOf(hash));
    const count = await this.db.transaction(async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`SELECT v.id ${old} ORDER BY v.id FOR UPDATE OF v`);
      const ids = [...rows].map(({ id }) => id);
      if (ids.length === 0) return 0;
      // Nobody can comment on these any more, but somebody may have done it just before.
      const isOpen = and(
        eq(psdCommentThreads.versionId, psdVersions.id),
        isNull(psdCommentThreads.resolvedAt),
      );
      const open = tx.select({ id: psdCommentThreads.id }).from(psdCommentThreads).where(isOpen);
      const gone = await tx
        .delete(psdVersions)
        .where(
          and(
            inArray(psdVersions.id, ids),
            or(isNotNull(psdVersions.expiresAt), notExists(open)),
          ),
        )
        .returning();
      const past = new Map(
        gone.map(({ hash, assetId: id }) => [
          `${id} ${hash}`,
          { assetId: id, hash, fingerprint: fingerprints.get(hash) },
        ]),
      );
      const kept = gone.filter(({ id }) => taken.has(id));
      if (kept.length > 0)
        await tx
          .insert(psdVersionLayers)
          .values(kept.map((version) => ({ ...version, layers: taken.get(version.id) })))
          .onConflictDoNothing();
      for (const content of past.values())
        await tx
          .insert(psdPastContents)
          .values(content)
          .onConflictDoUpdate({
            target: [psdPastContents.assetId, psdPastContents.hash],
            set: {
              fingerprint: sql`coalesce(excluded.fingerprint, ${psdPastContents.fingerprint})`,
            },
          });
      await this.leave(tx, gone.map(({ hash }) => hash));
      return gone.length;
    });
    await this.db.execute(sql`
      DELETE FROM psd_version_layers v
      WHERE ${assetId ? sql`v.asset_id = ${assetId}` : sql`true`} AND NOT ${isTaken}`);
    await this.removeUnused();
    return count;
  }

  /**
   * Whether somebody works with the version `v` for a task, or may turn out to do so. Plane is
   * only asked now and then, so any version that was the newest one after the last answer may be
   * the one a task was started with. So may one from shortly before, because Plane notes a start
   * a little late. That is given up when it was replaced before `oldest`.
   */
  private mayBeTaken(oldest: string): SQL {
    const next = sql`(
      SELECT min(newer.created_at) FROM (
        SELECT asset_id, number, created_at FROM psd_versions WHERE NOT is_conflict
        UNION ALL SELECT asset_id, number, created_at FROM psd_version_layers
      ) newer WHERE newer.asset_id = v.asset_id AND newer.number > v.number
    )`;
    return sql`EXISTS (
      SELECT 1 FROM ${planeLinks} t WHERE t.psd_id = v.asset_id AND (
        v.number IN (t.taken_version, t.replaced_version)
        OR ${next} > greatest(
          coalesce(t.checked_at - interval '1 hour', t.created_at), ${oldest}::timestamptz
        )
      )
    )`;
  }

  /** The newest version that was there at this time, also when it is deleted by now. */
  async numberAt(assetId: string, time: Date): Promise<number> {
    const [found] = await this.db.execute<{ number: number }>(sql`
      SELECT coalesce(
        max(number) FILTER (WHERE created_at <= ${time.toISOString()}::timestamptz),
        greatest(min(number) - 1, 1)
      )::int AS number
      FROM (
        SELECT number, created_at FROM psd_versions WHERE asset_id = ${assetId} AND NOT is_conflict
        UNION ALL SELECT number, created_at FROM psd_version_layers WHERE asset_id = ${assetId}
      ) known`);
    return found!.number;
  }

  /** The version of this number. Its `hash` is only there while its content is. */
  async find(
    assetId: string,
    number: number,
  ): Promise<{ hash: string } | { layers: string | null } | undefined> {
    const [version] = await this.db
      .select({ hash: psdVersions.hash })
      .from(psdVersions)
      .where(
        and(
          ...[eq(psdVersions.assetId, assetId), eq(psdVersions.number, number)],
          eq(psdVersions.isConflict, false),
        ),
      );
    if (version) return version;
    const [left] = await this.db
      .select({ layers: psdVersionLayers.layers })
      .from(psdVersionLayers)
      .where(and(eq(psdVersionLayers.assetId, assetId), eq(psdVersionLayers.number, number)));
    return left;
  }

  /** Notes content that may not be needed any more, together with the change that caused it. */
  async leave(tx: Pick<Database, 'insert'>, hashes: readonly string[]): Promise<void> {
    if (hashes.length === 0) return;
    const values = [...new Set(hashes)].map((hash) => ({ hash }));
    await tx.insert(psdUnusedContents).values(values).onConflictDoNothing();
  }

  /**
   * Removes the noted content that no file, no version and no design file refers to. What an
   * interruption leaves behind is still noted and goes the next time. Returns how much went.
   */
  async removeUnused(): Promise<number> {
    let count = 0;
    let failure: unknown;
    for (const { hash } of await this.db.select().from(psdUnusedContents))
      count += await this.db
        .transaction(async (tx) => {
          await lock(tx, hash);
          const uses =
            (await tx.$count(psdAssets, eq(psdAssets.hash, hash))) +
            (await tx.$count(psdVersions, eq(psdVersions.hash, hash))) +
            (await tx.$count(psdDesigns, eq(psdDesigns.baseHash, hash)));
          if (uses === 0) await this.options.storage.removeEverything(hash);
          const done = await tx
            .delete(psdUnusedContents)
            .where(eq(psdUnusedContents.hash, hash))
            .returning();
          return uses === 0 ? done.length : 0;
        })
        .catch((error: unknown) => {
          failure ??= error;
          return 0;
        });
    if (failure) throw failure;
    return count;
  }

  /** What is needed later to tell whether a file was made from one of these contents. */
  private async fingerprintsOf(
    contents: Iterable<{ hash: string }>,
  ): Promise<Map<string, StoredFingerprint>> {
    const found = new Map<string, StoredFingerprint>();
    for (const { hash } of contents) {
      const fingerprint = await this.read([hash], (folder) => {
        const task = { type: 'fingerprint', source: join(folder, hash) } as const;
        return runWorker(task, this.options.limits);
      });
      if (fingerprint) found.set(hash, fingerprint);
    }
    return found;
  }

  /**
   * Whether somebody had the current version open when they saved this file. Only where the app
   * has written over a file can Photoshop still have had the one before.
   */
  private async isMadeFrom(
    assetId: string,
    saved: string,
    { base, older }: Basis,
  ): Promise<boolean> {
    const others = [...new Set(older)].filter((hash) => hash !== base);
    if (others.includes(saved)) return false;
    if (others.length === 0) return true;
    const past = await this.db
      .select()
      .from(psdPastContents)
      .where(and(eq(psdPastContents.assetId, assetId), inArray(psdPastContents.hash, others)));
    const remembered = past.flatMap(({ fingerprint }) => fingerprint ?? []);
    const known = new Set(past.flatMap(({ hash, fingerprint }) => (fingerprint ? [hash] : [])));
    const stored = others.filter((hash) => !known.has(hash));
    const origin = await this.read([saved, base, ...stored], (folder) => {
      const task = { type: 'origin', folder, saved, current: base, older: stored } as const;
      return runWorker({ ...task, remembered }, this.options.limits);
    });
    // Asking once too often is better than losing the work of somebody.
    return origin?.isCurrent ?? false;
  }

  /**
   * Reads originals, one group at a time because the files are large. Returns nothing when one is
   * missing or cannot be read.
   */
  private async read<T>(
    hashes: readonly string[],
    use: (folder: string) => Promise<T>,
  ): Promise<T | undefined> {
    const work = this.lastReading.then(async () => {
      const files = await this.options.storage.openOriginals(hashes);
      if (!files) return undefined;
      try {
        return await use(files.path);
      } finally {
        await files.release();
      }
    });
    this.lastReading = work.catch(() => undefined);
    return work.catch((error: unknown) => {
      if (error instanceof StorageError) throw error;
      this.options.log.error({ event: 'psd_origin_unknown', error: String(error) });
      return undefined;
    });
  }
}

/** The content of an earlier version as a new one. */
const broughtBack = ({ hash, size, number }: PsdVersion, userId: string): NewVersion => ({
  ...{ hash, size, userId },
  source: 'restore',
  restoredFrom: number,
});

/** Asked again when something is stored. The role stays as it is until the end. */
async function assertStillMay(tx: Transaction, userId: string, needed: Capability): Promise<void> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('share');
  if (!user) throw new NotAllowedError(needed);
  assertMay(user, needed);
}

/** Held until the end of the transaction, also against other processes of the app. */
const lock = (tx: Transaction, hash: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${hash}, 0))`);
