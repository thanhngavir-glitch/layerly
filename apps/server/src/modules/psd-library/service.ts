import { EventEmitter } from 'node:events';
import { and, count, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { projects } from '../projects/tables.js';
import { StorageError, type ObjectStorage } from '../../storage/index.js';
import { PsdQueue, type QueueLog } from './queue.js';
import { ProcessingError, runWorker, type WorkerLimits } from './run-worker.js';
import { PsdStorage } from './storage.js';
import { psdAssets, psdLayers, type PsdAsset, type PsdLayer } from './tables.js';

export type PsdLibraryOptions = {
  db: Database;
  storage: ObjectStorage;
  /** Where files in progress are. */
  dataDir: string;
  limits: WorkerLimits;
  log: QueueLog;
};
export type NewPsd = {
  projectId: string;
  name: string;
  hash: string;
  size: number;
  userId: string;
};
export type OnConflict = 'replace' | 'keep-both';
export type AddResult = { asset: PsdAsset } | { taken: PsdAsset };
export type FolderSummary = { count: number; covers: { id: string; hash: string }[] };

const UNIQUE_VIOLATION = '23505';
const MAX_NUMBER = 1000;
const COVERS = 4;
const isActive = isNull(psdAssets.deletedAt);

/** Names are compared as they look, although some systems store accents as separate characters. */
export function cleanName(name: string): string {
  const text = [...name.normalize('NFC')]
    .map((character) => (character < ' ' || '/\\\u007f'.includes(character) ? ' ' : character))
    .join('')
    .trim();
  return text.slice(-200) || 'Untitled.psd';
}

function numbered(name: string, number: number): string {
  const dot = name.lastIndexOf('.');
  const end = dot > 0 ? dot : name.length;
  return `${name.slice(0, end)} (${number})${name.slice(end)}`;
}

/** The shared library of Photoshop files. */
export class PsdLibrary {
  readonly storage: PsdStorage;
  readonly queue: PsdQueue;
  private readonly db: Database;
  private readonly changes = new EventEmitter().setMaxListeners(0);
  private readonly groups = new Map<string, Promise<string | undefined>>();
  private lastGroup: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: PsdLibraryOptions) {
    this.db = options.db;
    this.storage = new PsdStorage(options.storage, options.dataDir);
    this.queue = new PsdQueue({
      ...options,
      storage: this.storage,
      onChange: ({ projectId }) => this.changed(projectId),
    });
  }

  async start(): Promise<void> {
    await this.queue.recover();
    this.queue.wake();
  }

  /** Tells everyone who is looking at the library that something in this folder is different. */
  changed(projectId: string): void {
    this.changes.emit('change', projectId);
  }

  onChange(listener: (projectId: string) => void): () => void {
    this.changes.on('change', listener);
    return () => this.changes.off('change', listener);
  }

  // ---- Looking

  async list(projectId: string): Promise<PsdAsset[]> {
    return this.db
      .select()
      .from(psdAssets)
      .where(and(eq(psdAssets.projectId, projectId), isActive))
      .orderBy(desc(psdAssets.createdAt), psdAssets.name);
  }

  /** How many files each folder has, and the newest ones that have a picture. */
  async summaries(): Promise<Map<string, FolderSummary>> {
    const counts = await this.db
      .select({ projectId: psdAssets.projectId, count: count() })
      .from(psdAssets)
      .where(isActive)
      .groupBy(psdAssets.projectId);
    const place = sql<number>`row_number() over (partition by ${psdAssets.projectId} order by ${psdAssets.createdAt} desc)`;
    const ranked = this.db
      .select({
        projectId: psdAssets.projectId,
        id: psdAssets.id,
        hash: psdAssets.hash,
        place: place.as('place'),
      })
      .from(psdAssets)
      .where(and(isActive, eq(psdAssets.status, 'ready')))
      .as('ranked');
    const covers = await this.db
      .select()
      .from(ranked)
      .where(sql`${ranked.place} <= ${COVERS}`)
      .orderBy(ranked.place);
    const summaries = new Map<string, FolderSummary>(
      counts.map(({ projectId, count: files }) => [projectId, { count: files, covers: [] }]),
    );
    for (const { projectId, id, hash } of covers)
      summaries.get(projectId)?.covers.push({ id, hash });
    return summaries;
  }

  /** Files in deleted folders are hidden as well. */
  async get(id: string): Promise<PsdAsset | undefined> {
    const rows = await this.db
      .select({ asset: psdAssets })
      .from(psdAssets)
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .where(and(eq(psdAssets.id, id), isActive, isNull(projects.deletedAt)));
    return rows[0]?.asset;
  }

  async getDeleted(id: string): Promise<PsdAsset | undefined> {
    const rows = await this.db
      .select()
      .from(psdAssets)
      .where(and(eq(psdAssets.id, id), isNotNull(psdAssets.deletedAt)));
    return rows[0];
  }

  async layer(assetId: string, nodeId: number): Promise<PsdLayer | undefined> {
    const rows = await this.db
      .select()
      .from(psdLayers)
      .where(and(eq(psdLayers.assetId, assetId), eq(psdLayers.nodeId, nodeId)));
    return rows[0];
  }

  // ---- Changing

  /**
   * Adds a file whose content is stored already. When the name is in use, it depends on
   * `onConflict` what happens. Without it nothing is changed and the other file is returned.
   */
  async add(file: NewPsd, onConflict?: OnConflict): Promise<AddResult> {
    const { projectId, hash, size, userId: uploadedBy } = file;
    const name = cleanName(file.name);
    // Someone else can take a name between looking and writing, so this may need another round.
    for (let number = 1; number < MAX_NUMBER; ) {
      const taken = await this.findByName(projectId, name);
      if (taken && !onConflict) return { taken };
      const isReplacing = taken !== undefined && onConflict === 'replace';
      if (taken && !isReplacing) number += 1;
      const free = number === 1 ? name : numbered(name, number);
      const asset = await unlessTaken(() =>
        isReplacing
          ? this.replace(taken, file)
          : this.insert({ projectId, hash, size, uploadedBy, name: free }),
      );
      if (asset) return { asset: this.announce(asset) };
    }
    throw new Error(`No free name was found for a file in folder ${projectId}`);
  }

  async remove({ id, projectId }: PsdAsset): Promise<void> {
    await this.db.update(psdAssets).set({ deletedAt: new Date() }).where(eq(psdAssets.id, id));
    this.changed(projectId);
  }

  /** The file gets a number when its name was taken since it was deleted. */
  async restore({ id, name }: PsdAsset): Promise<PsdAsset> {
    for (let number = 1; number < MAX_NUMBER; number += 1) {
      const free = number === 1 ? name : numbered(name, number);
      const asset = await unlessTaken(async () => {
        const change = this.db.update(psdAssets).set({ deletedAt: null, name: free });
        return (await change.where(eq(psdAssets.id, id)).returning())[0];
      });
      if (asset) return this.announce(asset);
    }
    throw new Error(`No free name was found for file ${id}`);
  }

  /** Processes a file again, after a failure or when its pictures are gone. */
  async process({ id, projectId }: PsdAsset): Promise<void> {
    await this.db
      .update(psdAssets)
      .set({ status: 'queued', error: null, attempts: 0, updatedAt: new Date() })
      .where(and(eq(psdAssets.id, id), inArray(psdAssets.status, ['ready', 'failed'])));
    this.changed(projectId);
    this.queue.wake();
  }

  // ---- Pictures

  /** Whether the pictures are there. After restoring a backup they have to be made again. */
  async hasPictures(asset: PsdAsset): Promise<boolean> {
    if (asset.status !== 'ready') return false;
    if (await this.storage.hasPictures(asset.hash)) return true;
    await this.process(asset);
    return false;
  }

  /**
   * Where the PNG of a layer is stored, or of a group as it looks in the file. Returns nothing
   * when there is nothing to see. Groups are put together once and kept.
   */
  async nodePicture({ hash }: PsdAsset, layer: PsdLayer): Promise<string | undefined> {
    if (layer.kind !== 'group')
      return layer.pictureHash ? this.storage.picture(hash, layer.pictureHash) : undefined;
    const target = this.storage.group(hash, layer.nodeId);
    if (await this.storage.objects.head(target, true)) return target;
    const running = this.groups.get(target);
    if (running) return running;
    // One at a time, because each of them may need a lot of memory.
    const work = this.lastGroup.then(() => this.composeGroup(hash, layer.nodeId, target));
    this.lastGroup = work.catch(() => undefined);
    this.groups.set(target, work);
    return work.finally(() => this.groups.delete(target));
  }

  private async composeGroup(
    hash: string,
    nodeId: number,
    target: string,
  ): Promise<string | undefined> {
    const work = await this.storage.openGroup(hash, nodeId);
    if (!work) throw new ProcessingError('Some pictures of this file are missing');
    try {
      const task = { type: 'group', folder: work.path, nodeId, target: work.draft } as const;
      const { isEmpty } = await runWorker(task, this.options.limits);
      if (isEmpty) return undefined;
      await this.storage.objects.adopt(target, work.draft);
      return target;
    } finally {
      await work.release();
    }
  }

  // ---- Maintenance

  /**
   * Makes all pictures again, for example after restoring a backup. Returns how many files are
   * ready and those that were ready before and are not any more.
   */
  async rebuild(): Promise<{ ready: number; lost: PsdAsset[] }> {
    const findFailed = () => this.db.select().from(psdAssets).where(eq(psdAssets.status, 'failed'));
    const known = new Set((await findFailed()).map(({ id }) => id));
    await this.storage.removeAllDerived();
    await this.db.update(psdAssets).set({ status: 'queued', error: null, attempts: 0 });
    this.queue.wake();
    await this.queue.idle();
    if (this.queue.isPaused) {
      await this.queue.stop();
      throw new StorageError('The storage went away. Start again when it is back');
    }
    const failed = await findFailed();
    return {
      ready: await this.db.$count(psdAssets, eq(psdAssets.status, 'ready')),
      lost: failed.filter(({ id }) => !known.has(id)),
    };
  }

  /**
   * Forgets files that were deleted before this time. An original leaves the storage only when no
   * entry uses it any more, deleted or not.
   */
  async purge(before: Date): Promise<{ entries: number; originals: number }> {
    const oldFolders = this.db
      .select({ id: projects.id })
      .from(projects)
      .where(lt(projects.deletedAt, before));
    const gone = await this.db
      .delete(psdAssets)
      .where(or(lt(psdAssets.deletedAt, before), inArray(psdAssets.projectId, oldFolders)))
      .returning({ hash: psdAssets.hash });
    await this.db.delete(projects).where(lt(projects.deletedAt, before));
    let originals = 0;
    for (const hash of new Set(gone.map((asset) => asset.hash))) {
      const isUsed = await this.db.$count(psdAssets, eq(psdAssets.hash, hash));
      if (isUsed) continue;
      await this.storage.removeEverything(hash);
      originals += 1;
    }
    return { entries: gone.length, originals };
  }

  // ---- Helpers

  private announce(asset: PsdAsset): PsdAsset {
    this.changed(asset.projectId);
    this.queue.wake();
    return asset;
  }

  private async findByName(projectId: string, name: string): Promise<PsdAsset | undefined> {
    const rows = await this.db
      .select()
      .from(psdAssets)
      .where(and(eq(psdAssets.projectId, projectId), eq(psdAssets.name, name), isActive));
    return rows[0];
  }

  private async insert(values: typeof psdAssets.$inferInsert): Promise<PsdAsset | undefined> {
    return (await this.db.insert(psdAssets).values(values).returning())[0];
  }

  /**
   * The entry keeps its address and gets the new content. The old content becomes a deleted
   * entry, so that replacing the wrong file does not lose it at once.
   */
  private async replace(
    old: PsdAsset,
    { hash, size, userId }: NewPsd,
  ): Promise<PsdAsset | undefined> {
    return this.db.transaction(async (tx) => {
      const id = crypto.randomUUID();
      const status = old.status === 'processing' ? 'queued' : old.status;
      await tx.insert(psdAssets).values({ ...old, id, status, deletedAt: new Date() });
      await tx.update(psdLayers).set({ assetId: id }).where(eq(psdLayers.assetId, old.id));
      const [asset] = await tx
        .update(psdAssets)
        .set({
          hash,
          size,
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
        .where(eq(psdAssets.id, old.id))
        .returning();
      return asset;
    });
  }
}

/** Returns nothing when somebody else was faster and has the name now. */
async function unlessTaken<T>(write: () => Promise<T | undefined>): Promise<T | undefined> {
  try {
    return await write();
  } catch (error) {
    const { code, cause } = error as { code?: string; cause?: { code?: string } };
    if ((code ?? cause?.code) === UNIQUE_VIOLATION || cause?.code === UNIQUE_VIOLATION)
      return undefined;
    throw error;
  }
}
