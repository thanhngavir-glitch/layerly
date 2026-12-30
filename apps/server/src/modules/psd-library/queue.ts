import type { PsdLimits } from '@design-studio/psd-io/read';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { projects } from '../projects/tables.js';
import { StorageError } from '../../storage/index.js';
import { ProcessingError, runWorker, type WorkerLimits } from './run-worker.js';
import type { PsdStorage } from './storage.js';
import { psdAssets, psdLayers, type PsdAsset } from './tables.js';
import type { Converted } from './worker.js';

export type QueueLog = { error: (...args: any[]) => void };
export type QueueOptions = {
  db: Database;
  storage: PsdStorage;
  limits: WorkerLimits;
  log: QueueLog;
  /** Called whenever the state of a file has changed. */
  onChange: (asset: PsdAsset) => void;
  /** Called when pictures were made of content that the file does not have any more. */
  onReplaced: (hash: string) => Promise<void>;
};

const MAX_ATTEMPTS = 3;
const MAX_LAYERS = 20_000;
const LAYERS_PER_INSERT = 1000;
const FIRST_PAUSE_MS = 2000;
const LONGEST_PAUSE_MS = 60_000;
/** Files are refused by what they declare a bit before the process would be stopped. */
const SHARE_FOR_PIXELS = 0.9;
export const psdLimits = ({ memory }: WorkerLimits): PsdLimits => ({
  memory: memory * SHARE_FOR_PIXELS,
  layers: MAX_LAYERS,
});

/** Turns uploaded files into pictures, one after the other. The database keeps the order. */
export class PsdQueue {
  private running: Promise<void> | undefined;
  private isAskedAgain = false;
  /** Set while the storage cannot be reached. */
  private pause?: ReturnType<typeof setTimeout>;
  private pauseMs = FIRST_PAUSE_MS;
  private readonly stopping = new AbortController();

  constructor(private readonly options: QueueOptions) {}

  /** Files that were being processed when the server stopped have to wait in line again. */
  async recover(): Promise<void> {
    const { db, storage } = this.options;
    const wasRunning = eq(psdAssets.status, 'processing');
    await db
      .update(psdAssets)
      .set({ status: 'failed', error: 'Processing stopped the server several times' })
      .where(and(wasRunning, sql`${psdAssets.attempts} >= ${MAX_ATTEMPTS}`));
    await db.update(psdAssets).set({ status: 'queued' }).where(wasRunning);
    await storage.removeOldDrafts();
  }

  /** Whether files are waiting for the storage to come back. */
  get isPaused(): boolean {
    return this.pause !== undefined;
  }

  /** Starts working if there is something to do. Never waits. */
  wake(): void {
    if (this.stopping.signal.aborted || this.pause) return;
    if (this.running) {
      this.isAskedAgain = true;
      return;
    }
    this.running = this.work()
      .catch((error: unknown) =>
        this.options.log.error({ event: 'psd_queue_failed', error: String(error) }),
      )
      .finally(() => {
        this.running = undefined;
        if (!this.isAskedAgain) return;
        this.isAskedAgain = false;
        this.wake();
      });
  }

  /** Resolves when nothing is left to do. */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    clearTimeout(this.pause);
    await this.running;
  }

  private async work(): Promise<void> {
    while (!this.stopping.signal.aborted) {
      const asset = await this.takeNext();
      if (!asset) return;
      this.options.onChange(asset);
      if (!(await this.process(asset))) return this.waitForStorage();
      this.pauseMs = FIRST_PAUSE_MS;
    }
  }

  private waitForStorage(): void {
    if (this.stopping.signal.aborted) return;
    this.pause = setTimeout(() => {
      this.pause = undefined;
      this.wake();
    }, this.pauseMs);
    this.pauseMs = Math.min(this.pauseMs * 2, LONGEST_PAUSE_MS);
  }

  private async takeNext(): Promise<PsdAsset | undefined> {
    return this.options.db.transaction(async (tx) => {
      const [next] = await tx
        .select({ id: psdAssets.id })
        .from(psdAssets)
        .innerJoin(projects, eq(projects.id, psdAssets.projectId))
        .where(
          and(
            eq(psdAssets.status, 'queued'),
            isNull(psdAssets.deletedAt),
            isNull(projects.deletedAt),
          ),
        )
        .orderBy(asc(psdAssets.updatedAt))
        .limit(1)
        .for('update', { of: psdAssets, skipLocked: true });
      if (!next) return undefined;
      const rows = await tx
        .update(psdAssets)
        .set({ status: 'processing', error: null, attempts: sql`${psdAssets.attempts} + 1` })
        .where(eq(psdAssets.id, next.id))
        .returning();
      return rows[0];
    });
  }

  /** Returns false when the file has to wait because the storage is away. */
  private async process(asset: PsdAsset): Promise<boolean> {
    const { log, onChange } = this.options;
    let changed: PsdAsset | undefined;
    let isDone = true;
    try {
      changed = await this.save(asset, await this.convert(asset));
      if (!changed) await this.options.onReplaced(asset.hash);
    } catch (error) {
      isDone = !(error instanceof StorageError);
      if (!isDone) log.error({ event: 'psd_waits_for_storage', error: (error as Error).message });
      if (this.stopping.signal.aborted || !isDone) {
        // Nothing is wrong with the file, so this does not count as an attempt.
        [changed] = await this.finish(asset, { status: 'queued', attempts: asset.attempts - 1 });
      } else {
        const { message, cause } = error as Error;
        log.error({ event: 'psd_failed', asset: asset.id, error: message, cause });
        const isKnown = error instanceof ProcessingError;
        const reason = isKnown ? message : 'The file could not be processed';
        [changed] = await this.finish(asset, { status: 'failed', error: reason });
      }
    }
    if (changed) onChange(changed);
    return isDone;
  }

  /** Makes the pictures of an original. */
  async convert({ hash }: Pick<PsdAsset, 'hash'>): Promise<Converted> {
    const { storage, limits } = this.options;
    const work = await storage.openOriginal(hash);
    if (!work) throw new ProcessingError('The original file is missing');
    const { path: source, draft: folder } = work;
    try {
      const result = await runWorker(
        { type: 'convert', source, folder, limits: psdLimits(limits) },
        limits,
        this.stopping.signal,
      );
      await storage.finishDraft(folder, hash);
      return result;
    } finally {
      await work.release();
    }
  }

  private async save(asset: PsdAsset, converted: Converted): Promise<PsdAsset | undefined> {
    const { layers, ...facts } = converted;
    return this.options.db.transaction(async (tx) => {
      const [changed] = await this.finish(asset, { status: 'ready', attempts: 0, ...facts }, tx);
      if (!changed) return undefined;
      await tx.delete(psdLayers).where(eq(psdLayers.assetId, asset.id));
      for (let at = 0; at < layers.length; at += LAYERS_PER_INSERT)
        await tx
          .insert(psdLayers)
          .values(
            layers
              .slice(at, at + LAYERS_PER_INSERT)
              .map((layer) => ({ ...layer, assetId: asset.id })),
          );
      return changed;
    });
  }

  /** Changes nothing when the file was replaced in the meantime. */
  private async finish(
    { id, hash }: PsdAsset,
    change: Partial<PsdAsset>,
    db: Pick<Database, 'update'> = this.options.db,
  ): Promise<PsdAsset[]> {
    return db
      .update(psdAssets)
      .set({ ...change, updatedAt: new Date() })
      .where(
        and(eq(psdAssets.id, id), eq(psdAssets.hash, hash), eq(psdAssets.status, 'processing')),
      )
      .returning();
  }
}
