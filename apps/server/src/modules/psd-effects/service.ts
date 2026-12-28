import {
  DEFAULT_LOOK,
  EFFECT_LIMITS,
  EffectError,
  inspectEffect,
  type Effect,
  type EffectFile,
  type EffectKind,
  type EffectLook,
} from '@design-studio/effects';
import { and, asc, count, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { collect, eachOf, type ObjectStorage } from '../../storage/index.js';
import type { BlobStore } from '../blobs/index.js';
import { psdAssets } from '../psd-library/tables.js';
import { psdEffectFiles, psdEffects } from './tables.js';

export type NewEffect = {
  kind: EffectKind;
  name: string;
  look: Partial<EffectLook>;
  files: Pick<EffectFile, 'role' | 'name' | 'hash'>[];
};
export type EffectChange = { name?: string; look?: Partial<EffectLook> };
export type EffectsOptions = { db: Database; storage: ObjectStorage; files: BlobStore };
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const HOUR_MS = 3_600_000;
/** A deleted effect can come back for this long, and an uploaded file waits for its effect. */
const KEPT_MS = 24 * HOUR_MS;
const FILES_PER_QUESTION = 500;
const AT_ONCE = 8;

/** The files are not there, so they have to be uploaded first. */
export class MissingFileError extends Error {}

/** The animated effects on PSDs. */
export class PsdEffects {
  private lastInspection: Promise<unknown> = Promise.resolve();
  private cleaning?: ReturnType<typeof setInterval>;

  constructor(private readonly options: EffectsOptions) {}

  /** Cleans up now and then until the app stops. */
  start(onFailure: (error: unknown) => void): void {
    const clean = () => void this.cleanUp().catch(onFailure);
    clean();
    this.cleaning = setInterval(clean, HOUR_MS).unref();
  }

  stop(): void {
    clearInterval(this.cleaning);
  }

  async list(assetId: string): Promise<Effect[]> {
    const rows = await this.options.db
      .select()
      .from(psdEffects)
      .where(and(eq(psdEffects.assetId, assetId), isNull(psdEffects.deletedAt)))
      .orderBy(asc(psdEffects.createdAt), asc(psdEffects.id));
    const files = await filesOf(
      this.options.db,
      rows.map(({ id }) => id),
    );
    return rows.map(({ id, kind, name, look, facts }) => ({
      ...{ id, kind, name, facts },
      // One that was saved before something new could be changed gets the usual value for it.
      look: { ...DEFAULT_LOOK, ...look },
      files: files.get(id) ?? [],
    }));
  }

  private async get(assetId: string, id: string): Promise<Effect | undefined> {
    return (await this.list(assetId)).find((effect) => effect.id === id);
  }

  /** Adds an effect whose files are stored already. They are checked here once more. */
  async add(assetId: string, effect: NewEffect, userId: string): Promise<Effect> {
    const { kind, name, look } = effect;
    const { db, files: store, storage } = this.options;
    // One after the other, because a large picture has to be in memory as a whole.
    const work = this.lastInspection.then(() =>
      db.transaction(async (tx) => {
        // Nothing is removed until these files belong to the effect.
        await lockFiles(tx, 'shared');
        const stored = new Map<string, Pick<EffectFile, 'hash' | 'size' | 'type'>>();
        const hashes = new Set(effect.files.map(({ hash }) => hash));
        await eachOf(hashes, AT_ONCE, async (hash) => {
          const found = await store.find(hash);
          if (!found) throw new MissingFileError();
          stored.set(hash, { hash, size: found.size, type: found.type });
        });
        const files = effect.files.map((file) => ({ ...file, ...stored.get(file.hash)! }));
        const facts = await inspectEffect(
          kind,
          files.map((file) => ({
            ...file,
            read: async (length) => {
              const range = length === undefined ? undefined : { start: 0, end: length - 1 };
              const object = await storage.read(store.keyOf(file.hash), range);
              if (!object) throw new MissingFileError();
              return collect(object.stream);
            },
          })),
        );
        const { front } = await makeRoom(tx, assetId);
        const [row] = await tx
          .insert(psdEffects)
          .values({
            ...{ assetId, kind, name, facts, createdBy: userId },
            look: { ...DEFAULT_LOOK, order: front + 1, ...look },
          })
          .returning();
        const { id } = row!;
        await tx
          .insert(psdEffectFiles)
          .values(files.map((file, place) => ({ ...file, effectId: id, place })));
        return { id, kind, name, facts, look: row!.look, files };
      }),
    );
    this.lastInspection = work.catch(() => undefined);
    return work;
  }

  /** Only what is in the change is written, so that two people can change different things. */
  async change(
    assetId: string,
    id: string,
    { name, look }: EffectChange,
  ): Promise<Effect | undefined> {
    const values = {
      ...(name !== undefined && { name }),
      ...(look && { look: sql`${psdEffects.look} || ${JSON.stringify(look)}::jsonb` }),
    };
    if (Object.keys(values).length > 0)
      await this.options.db
        .update(psdEffects)
        .set(values)
        .where(and(isEffect(assetId, id), isNull(psdEffects.deletedAt)));
    return this.get(assetId, id);
  }

  async remove(assetId: string, id: string): Promise<boolean> {
    const gone = await this.options.db
      .update(psdEffects)
      .set({ deletedAt: new Date() })
      .where(and(isEffect(assetId, id), isNull(psdEffects.deletedAt)))
      .returning({ id: psdEffects.id });
    return gone.length > 0;
  }

  async restore(assetId: string, id: string): Promise<Effect | undefined> {
    await this.options.db.transaction(async (tx) => {
      const isGone = and(isEffect(assetId, id), isNotNull(psdEffects.deletedAt));
      if ((await tx.$count(psdEffects, isGone)) === 0) return;
      await makeRoom(tx, assetId);
      await tx.update(psdEffects).set({ deletedAt: null }).where(isGone);
    });
    return this.get(assetId, id);
  }

  /**
   * Forgets effects that were deleted a while ago, and removes the files that no effect has any
   * more. Returns how many files went.
   */
  async cleanUp(now = Date.now()): Promise<number> {
    const { db, storage, files } = this.options;
    const before = new Date(now - KEPT_MS);
    await db.delete(psdEffects).where(lt(psdEffects.deletedAt, before));
    let removed = 0;
    let hashes: string[] = [];
    const check = async () => {
      const unused = new Set(hashes);
      hashes = [];
      if (unused.size === 0) return;
      for (const { hash } of await db
        .select({ hash: psdEffectFiles.hash })
        .from(psdEffectFiles)
        .where(inArray(psdEffectFiles.hash, [...unused])))
        unused.delete(hash);
      for (const hash of unused)
        await db.transaction(async (tx) => {
          await lockFiles(tx, 'alone');
          if ((await tx.$count(psdEffectFiles, eq(psdEffectFiles.hash, hash))) > 0) return;
          await storage.remove(files.keyOf(hash));
          removed += 1;
        });
    };
    for await (const { key, modifiedAt } of storage.list(files.keyOf(''))) {
      if (modifiedAt >= before) continue;
      hashes.push(key.slice(files.keyOf('').length));
      if (hashes.length === FILES_PER_QUESTION) await check();
    }
    await check();
    return removed;
  }
}

/** How many effects each of these files has. */
export async function countEffects(
  db: Database,
  assetIds: readonly string[],
): Promise<Map<string, number>> {
  if (assetIds.length === 0) return new Map();
  const rows = await db
    .select({ id: psdEffects.assetId, count: count() })
    .from(psdEffects)
    .where(and(inArray(psdEffects.assetId, [...assetIds]), isNull(psdEffects.deletedAt)))
    .groupBy(psdEffects.assetId);
  return new Map(rows.map(({ id, count: effects }) => [id, effects]));
}

const isEffect = (assetId: string, id: string) =>
  and(eq(psdEffects.id, id), eq(psdEffects.assetId, assetId));

async function filesOf(
  db: Database,
  effectIds: readonly string[],
): Promise<Map<string, EffectFile[]>> {
  const files = new Map<string, EffectFile[]>(effectIds.map((id) => [id, []]));
  if (effectIds.length === 0) return files;
  const rows = await db
    .select()
    .from(psdEffectFiles)
    .where(inArray(psdEffectFiles.effectId, [...effectIds]))
    .orderBy(asc(psdEffectFiles.effectId), asc(psdEffectFiles.place));
  for (const { effectId, role, name, hash, size, type } of rows)
    files.get(effectId)!.push({ role, name, hash, size, type });
  return files;
}

/** Refuses one more effect when there are too many. Nobody else can add one until the end. */
async function makeRoom(tx: Transaction, assetId: string): Promise<{ front: number }> {
  await tx
    .select({ id: psdAssets.id })
    .from(psdAssets)
    .where(eq(psdAssets.id, assetId))
    .for('update');
  const [now] = await tx
    .select({
      count: count(),
      front: sql<number>`coalesce(max((${psdEffects.look}->>'order')::float8), 0)`.mapWith(Number),
    })
    .from(psdEffects)
    .where(and(eq(psdEffects.assetId, assetId), isNull(psdEffects.deletedAt)));
  if (now!.count >= EFFECT_LIMITS.effects)
    throw new EffectError(`A file can have up to ${EFFECT_LIMITS.effects} effects.`);
  return { front: now!.front };
}

/** Held until the end of the transaction, also against other processes of the app. */
const lockFiles = (tx: Transaction, mode: 'shared' | 'alone') =>
  tx.execute(
    mode === 'shared'
      ? sql`SELECT pg_advisory_xact_lock_shared(hashtextextended('effect-files', 0))`
      : sql`SELECT pg_advisory_xact_lock(hashtextextended('effect-files', 0))`,
  );
