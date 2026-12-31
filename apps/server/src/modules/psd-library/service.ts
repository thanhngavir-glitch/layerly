import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import {
  PsdError,
  walkNodes,
  type PsdLayers,
  type PsdManifest,
  type PsdTexts,
} from '@design-studio/psd-io';
import type { Database } from '../../db/index.js';
import type { User } from '../../db/schema.js';
import { capabilitiesOf } from '../permissions/index.js';
import { foldersBelow, holdFolder, isInSight, NO_WAY_BACK, projects } from '../projects/index.js';
import { BlobError, type BlobStore } from '../blobs/index.js';
import { pendingChanges } from '../plane/pending.js';
import { psdDesigns } from '../psd-designs/tables.js';
import { countEffects } from '../psd-effects/service.js';
import { eachOf, readAll, StorageError, type ObjectStorage } from '../../storage/index.js';
import { moveFiles, type Move, type MoveResult } from './moving.js';
import { numbered, unlessTaken } from './names.js';
import { psdLimits, PsdQueue, type QueueLog } from './queue.js';
import { ProcessingError, runWorker, type WorkerLimits } from './run-worker.js';
import { PsdReviews } from './reviews.js';
import { PsdStorage, TEXTS_FILE, type CanvasSize } from './storage.js';
import {
  psdAssets,
  psdLayers,
  psdVersions,
  type PsdAsset,
  type PsdLayer,
  type PsdVersion,
} from './tables.js';
import { isThere, PsdTeam } from './team.js';
import {
  PsdVersions,
  type Basis,
  type NewVersion,
  type Place,
  type SavedVersion,
  type VersionLimits,
} from './versions.js';

export type PsdLibraryOptions = {
  db: Database;
  storage: ObjectStorage;
  /** Where files in progress are. */
  dataDir: string;
  limits: WorkerLimits;
  versions: VersionLimits;
  /** How long somebody counts as editing after they saved last. */
  editMinutes: number;
  log: QueueLog;
  /** The clock of this computer, unless a test has its own. */
  now?: () => Date;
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
/** What is different in a folder: the files, or only what people say about them or lay on them. */
export type LibraryChange = {
  projectId: string;
  /** Other folders for which it is the same news. */
  others?: string[];
  comments?: true;
  effects?: true;
  tasks?: true;
};
export type SavedNews = { asset: PsdAsset; userId: string };
export type DiscussedVersion = {
  id: string;
  number: number;
  isConflict: boolean;
  size: CanvasSize | null;
};
/** What is in a folder, at every depth. */
export type FolderSummary = {
  count: number;
  folderCount: number;
  covers: { id: string; hash: string }[];
};

const MAX_NUMBER = 1000;
const COVERS = 4;
const SIZES_AT_ONCE = 8;
const KEPT_AT_ONCE = 8;
const MINUTE_MS = 60_000;
const PRUNE_EVERY_MS = 60 * MINUTE_MS;
const isActive = isNull(psdAssets.deletedAt);

/** Names are compared as they look, although some systems store accents as separate characters. */
export function cleanName(name: string): string {
  const text = [...name.normalize('NFC')]
    .map((character) => (character < ' ' || '/\\\u007f'.includes(character) ? ' ' : character))
    .join('')
    .trim();
  return text.slice(-200) || 'Untitled.psd';
}

/** The shared library of Photoshop files. */
export class PsdLibrary {
  readonly storage: PsdStorage;
  readonly queue: PsdQueue;
  readonly versions: PsdVersions;
  readonly team: PsdTeam;
  readonly reviews: PsdReviews;
  private readonly db: Database;
  private readonly changes = new EventEmitter().setMaxListeners(0);
  private readonly groups = new Map<string, Promise<string | undefined>>();
  private readonly pictures = new Map<string, Promise<unknown>>();
  private lastGroup: Promise<unknown> = Promise.resolve();
  private readonly texts = new Map<string, Promise<string>>();
  private lastTexts: Promise<unknown> = Promise.resolve();
  private readonly timers: ReturnType<typeof setInterval>[] = [];

  constructor(private readonly options: PsdLibraryOptions) {
    this.db = options.db;
    this.storage = new PsdStorage(options.storage, options.dataDir);
    this.queue = new PsdQueue({
      ...options,
      storage: this.storage,
      onChange: ({ projectId }) => this.changed(projectId),
      // Its version may have been deleted in the meantime. The next cleanup finds out.
      onReplaced: (hash) => this.versions.leave(this.db, [hash]),
    });
    this.versions = new PsdVersions({
      ...options,
      storage: this.storage,
      layersOf: async (hash) => {
        const layers = await this.layersOf(hash);
        return layers && JSON.stringify(layers);
      },
    });
    this.team = new PsdTeam(this.db, options.editMinutes * MINUTE_MS);
    this.reviews = new PsdReviews(this.db);
  }

  async start(): Promise<void> {
    await this.queue.recover();
    this.queue.wake();
    const every = (ms: number, name: string, work: () => Promise<unknown>) => {
      const run = () =>
        work().catch((error: unknown) =>
          this.options.log.error({ event: `psd_${name}_failed`, error: String(error) }),
        );
      this.timers.push(setInterval(() => void run(), ms).unref());
      return run();
    };
    void every(PRUNE_EVERY_MS, 'prune', () => this.versions.prune());
    void every(MINUTE_MS, 'edits', async () => {
      for (const projectId of await this.team.endIdleEdits()) this.changed(projectId);
    });
  }

  async stop(): Promise<void> {
    for (const timer of this.timers) clearInterval(timer);
    await this.queue.stop();
  }

  /** Tells everyone who is looking at the library that something in this folder is different. */
  changed(projectId: string, others: readonly string[] = []): void {
    const change: LibraryChange = { projectId, ...(others.length > 0 && { others: [...others] }) };
    this.changes.emit('change', change);
  }

  /**
   * A folder came, went or has another name. Those in it show the way to it or go with it, and the
   * one around it shows it.
   */
  async folderChanged({ id, parentId }: { id: string; parentId: string | null }): Promise<void> {
    const below = await foldersBelow(this.db, [id]);
    this.changed(id, [...(parentId ? [parentId] : []), ...below]);
  }

  /** The same for comments. Computers that follow files have nothing to do then. */
  commented(projectId: string): void {
    this.changes.emit('change', { projectId, comments: true } satisfies LibraryChange);
  }

  /** And for the effects on a file, which are not a part of it either. */
  effectsChanged(projectId: string): void {
    this.changes.emit('change', { projectId, effects: true } satisfies LibraryChange);
  }

  /** And for the work on the tasks that a file is linked to. */
  tasksChanged(projectId: string): void {
    this.changes.emit('change', { projectId, tasks: true } satisfies LibraryChange);
  }

  /** Somebody may do more or less than before, or was locked out. */
  async accountChanged(user: User): Promise<void> {
    if (!capabilitiesOf(user).writeLibrary)
      for (const projectId of await this.team.stopAllEditing(user.id)) this.changed(projectId);
    this.changes.emit('account', user.id);
  }

  onChange(listener: (change: LibraryChange) => void): () => void {
    return this.listen('change', listener);
  }

  onAccountChange(listener: (userId: string) => void): () => void {
    return this.listen('account', listener);
  }

  /** Hears of every new version that everybody sees now. */
  onSaved(listener: (news: SavedNews) => void): () => void {
    return this.listen('saved', listener);
  }

  private listen<T>(event: string, listener: (news: T) => void): () => void {
    this.changes.on(event, listener);
    return () => this.changes.off(event, listener);
  }

  // ---- Looking

  async list(projectId: string): Promise<PsdAsset[]> {
    return this.db
      .select()
      .from(psdAssets)
      .where(and(eq(psdAssets.projectId, projectId), isActive))
      .orderBy(desc(psdAssets.createdAt), psdAssets.name);
  }

  /** Files in every folder that can be opened. */
  async listAll(): Promise<PsdAsset[]> {
    return this.db.select().from(psdAssets).where(isThere).orderBy(psdAssets.name);
  }

  /**
   * How much each folder holds with the folders in it, and the newest files that have a picture.
   * Only for the folders in this one, if there is one given.
   */
  async summaries(parentId?: string): Promise<Map<string, FolderSummary>> {
    const isMeant = parentId ? sql`parent_id = ${parentId}` : sql`true`;
    const rows = await this.db.execute<{
      id: string;
      count: number;
      folderCount: number;
      ids: string[] | null;
      hashes: string[] | null;
    }>(sql`
      WITH RECURSIVE tree AS (
        SELECT id AS top, id FROM projects WHERE ${isMeant} AND ${isInSight(sql`id`)}
        UNION ALL
        SELECT tree.top, inner_one.id
        FROM projects inner_one JOIN tree ON inner_one.parent_id = tree.id
        WHERE inner_one.deleted_at IS NULL
      ), pictured AS (
        SELECT tree.top, a.id, a.hash,
          row_number() OVER (PARTITION BY tree.top ORDER BY a.created_at DESC) AS place
        FROM tree JOIN psd_assets a ON a.project_id = tree.id
        WHERE a.deleted_at IS NULL AND a.status = 'ready'
      ), covers AS (
        SELECT top, array_agg(id::text ORDER BY place) AS ids, array_agg(hash ORDER BY place) AS hashes
        FROM pictured WHERE place <= ${COVERS} GROUP BY top
      ), files AS (
        SELECT project_id, count(*) AS count FROM psd_assets WHERE deleted_at IS NULL GROUP BY project_id
      ), sums AS (
        SELECT tree.top, coalesce(sum(files.count), 0)::int AS count, count(*)::int - 1 AS inside
        FROM tree LEFT JOIN files ON files.project_id = tree.id GROUP BY tree.top
      )
      SELECT sums.top AS id, sums.count, sums.inside AS "folderCount", covers.ids, covers.hashes
      FROM sums LEFT JOIN covers ON covers.top = sums.top`);
    return new Map(
      [...rows].map(({ id, count, folderCount, ids, hashes }) => [
        id,
        {
          count,
          folderCount,
          covers: (ids ?? []).map((cover, index) => ({ id: cover, hash: hashes![index]! })),
        },
      ]),
    );
  }

  async get(id: string): Promise<PsdAsset | undefined> {
    return (await this.getAll([id]))[0];
  }

  /** Those of these files that can be opened. Files in folders that nobody sees are hidden as well. */
  async getAll(ids: readonly string[]): Promise<PsdAsset[]> {
    if (ids.length === 0) return [];
    return this.db
      .select()
      .from(psdAssets)
      .where(and(inArray(psdAssets.id, [...ids]), isThere));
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

  /** Files with old versions that nobody has decided about, with the names of their folders. */
  async waitingForPick(): Promise<
    { asset: PsdAsset; folder: string; versions: number; bytes: number }[]
  > {
    const waiting = await this.versions.waitingForPick();
    if (waiting.length === 0) return [];
    const rows = await this.db
      .select({ asset: psdAssets, folder: projects.name })
      .from(psdAssets)
      .innerJoin(projects, eq(projects.id, psdAssets.projectId))
      .where(
        inArray(
          psdAssets.id,
          waiting.map(({ assetId }) => assetId),
        ),
      );
    const files = new Map(rows.map((row) => [row.asset.id, row]));
    return waiting.flatMap(({ assetId, versions, bytes }) => {
      const file = files.get(assetId);
      return file ? [{ ...file, versions, bytes }] : [];
    });
  }

  /** How many effects lie on each of these files. */
  async effectsOn(assetIds: readonly string[]): Promise<Map<string, number>> {
    return countEffects(this.db, assetIds);
  }

  /** For which of these files this person has news for somebody who took them for a task. */
  async changedForTasks(assetIds: readonly string[], userName: string): Promise<Set<string>> {
    return pendingChanges(this.db, assetIds, userName);
  }

  // ---- Changing

  /**
   * Adds a file whose content is stored already. When the name is in use, it depends on
   * `onConflict` what happens. Without it nothing is changed and the other file is returned.
   */
  async add(file: NewPsd, onConflict?: OnConflict): Promise<AddResult> {
    const { projectId, hash, size, userId } = file;
    const name = cleanName(file.name);
    // Someone else can take a name between looking and writing, so this may need another round.
    for (let number = 1; number < MAX_NUMBER; ) {
      const taken = await this.findByName(projectId, name);
      if (taken && !onConflict) return { taken };
      if (taken && onConflict === 'replace') {
        const version: NewVersion = { hash, size, userId, source: 'upload' };
        const saved = await this.addVersion(taken, version, undefined, { projectId, name });
        // It was deleted, moved or renamed a moment ago, so the name may be free now.
        if (!saved) continue;
        return { asset: saved.asset };
      }
      if (taken) number += 1;
      const free = number === 1 ? name : numbered(name, number);
      const asset = await unlessTaken(() => this.insert({ ...file, name: free }));
      if (asset) return { asset: this.announce(asset) };
    }
    throw new Error(`No free name was found for a file in folder ${projectId}`);
  }

  /**
   * Adds a version of a file and tells the people who follow it. `basis` is what a linked
   * computer knows about it. Returns nothing when the file is gone, or is not in the `place` that
   * was given.
   */
  async addVersion(
    { id }: PsdAsset,
    file: NewVersion,
    basis?: Basis,
    place?: Place,
  ): Promise<SavedVersion | undefined> {
    return this.publish(await this.versions.save(id, file, basis, place), file.userId);
  }

  async restoreVersion(
    asset: PsdAsset,
    version: PsdVersion,
    userId: string,
  ): Promise<SavedVersion | undefined> {
    return this.publish(await this.versions.restore(asset, version, userId), userId);
  }

  /** Computers that follow the file get the picked version when it was not the current one. */
  async pickVersion(
    asset: PsdAsset,
    version: PsdVersion,
    newestId: string,
    userId: string,
  ): Promise<SavedVersion | undefined> {
    const picked = await this.versions.pick(asset, version, newestId, userId);
    if (picked && !picked.isNew) this.changed(picked.asset.projectId);
    return this.publish(picked, userId);
  }

  async unpickVersion(asset: PsdAsset, userId: string): Promise<void> {
    await this.versions.unpick(asset, userId);
    this.changed(asset.projectId);
  }

  private async publish(
    saved: SavedVersion | undefined,
    userId: string,
  ): Promise<SavedVersion | undefined> {
    if (!saved?.isNew) return saved;
    const { asset, version } = saved;
    await this.team.stillEditing(asset.id, userId);
    await this.team.notify(asset, version);
    if (version.isConflict) this.changed(asset.projectId);
    else {
      this.announce(asset);
      this.changes.emit('saved', { asset, userId } satisfies SavedNews);
    }
    void this.versions
      .prune(asset.id)
      .catch((error: unknown) =>
        this.options.log.error({ event: 'psd_prune_failed', error: String(error) }),
      );
    return saved;
  }

  /**
   * Puts files into another folder. Nothing but their place changes, so all that belongs to them
   * stays. When a name is in use there it depends on `onConflict` what happens. Without it nothing
   * is moved.
   */
  async move(move: Move): Promise<MoveResult> {
    const result = await moveFiles(this.db, move);
    if ('moved' in result && result.moved.length > 0) this.changed(move.folderId, result.from);
    return result;
  }

  async remove({ id }: PsdAsset): Promise<void> {
    const rows = await this.db
      .update(psdAssets)
      .set({ deletedAt: new Date() })
      .where(eq(psdAssets.id, id))
      .returning({ projectId: psdAssets.projectId });
    // Somebody may have moved it a moment ago.
    for (const { projectId } of rows) this.changed(projectId);
  }

  /**
   * The file gets a number when its name was taken since it was deleted. It only comes back when
   * its folder is there.
   */
  async restore({ id, name, projectId }: PsdAsset): Promise<PsdAsset> {
    for (let number = 1; number < MAX_NUMBER; number += 1) {
      const free = number === 1 ? name : numbered(name, number);
      const asset = await unlessTaken(() =>
        this.db.transaction(async (tx) => {
          await holdFolder(tx, projectId, NO_WAY_BACK);
          const change = tx.update(psdAssets).set({ deletedAt: null, name: free });
          return (await change.where(eq(psdAssets.id, id)).returning())[0];
        }),
      );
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

  /** Whether there are pictures of content that this file had in one of its versions. */
  async hasEarlierPictures(assetId: string, hash: string): Promise<boolean> {
    return (await this.versions.has(assetId, hash)) && this.storage.hasPictures(hash);
  }

  /**
   * What a page has to know about versions to show their comments, the newest first. The size of
   * the picture is only there when comments have a place in it. One that cannot be read right now
   * is left out, as it is no reason to keep the comments from anybody.
   */
  async discussedVersions(assetId: string): Promise<DiscussedVersion[]> {
    const versions = await this.reviews.versions(assetId);
    const sizes = new Map<string, CanvasSize>();
    const placed = versions.filter((version) => version.placed > 0);
    await eachOf(placed, SIZES_AT_ONCE, async ({ hash }) => {
      const size = await this.storage.canvasSize(hash).catch((error: unknown) => {
        if (error instanceof StorageError || error instanceof PsdError) return undefined;
        throw error;
      });
      if (size) sizes.set(hash, size);
    });
    return versions.map((version) => {
      const { id, number, isConflict, hash } = version;
      const size = version.placed > 0 ? sizes.get(hash) : undefined;
      return { id, number, isConflict, size: size ?? null };
    });
  }

  /** Makes the pictures of an earlier version when somebody wants to see it. */
  async makePictures(hash: string): Promise<void> {
    if (await this.storage.hasPictures(hash)) return;
    const running = this.pictures.get(hash);
    if (running) return void (await running);
    const work = this.lastGroup.then(async () => {
      await this.queue.convert({ hash });
      // The version may have been deleted in the meantime. The next cleanup finds out.
      await this.versions.leave(this.db, [hash]);
    });
    this.lastGroup = work.catch(() => undefined);
    this.pictures.set(hash, work);
    await work.finally(() => this.pictures.delete(hash));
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

  /**
   * Where the words of the text layers are stored. They are read from the original when somebody
   * asks for the first time, and kept.
   */
  async textsOf(hash: string): Promise<string> {
    const target = this.storage.texts(hash);
    if (await this.storage.objects.head(target, true)) return target;
    const running = this.texts.get(hash);
    if (running) return running;
    // One at a time as well, but nobody waits for pictures to get a few words.
    const work = this.lastTexts.then(() => this.readTexts(hash, target));
    this.lastTexts = work.catch(() => undefined);
    this.texts.set(hash, work);
    return work.finally(() => this.texts.delete(hash));
  }

  private async readTexts(hash: string, target: string): Promise<string> {
    const work = await this.storage.openOriginal(hash);
    if (!work) throw new ProcessingError('The original file is missing');
    try {
      const { limits } = this.options;
      const { path: source, draft: folder } = work;
      await runWorker({ type: 'texts', source, folder, limits: psdLimits(limits) }, limits);
      await this.storage.objects.adopt(target, join(folder, TEXTS_FILE));
      return target;
    } finally {
      await work.release();
    }
  }

  /** The layers of an original and their words. Nothing when it cannot be read. */
  async layersOf(hash: string): Promise<PsdLayers | undefined> {
    const read = async (key: string) => {
      const stored = await readAll(this.storage.objects, key);
      if (!stored) throw new ProcessingError('Some files of this version are missing');
      return JSON.parse(stored.toString()) as unknown;
    };
    const unlessBroken = (error: unknown) => {
      if (error instanceof ProcessingError) return undefined;
      throw error;
    };
    const manifest = await this.makePictures(hash)
      .then(() => read(this.storage.manifest(hash)) as Promise<PsdManifest>)
      .catch(unlessBroken);
    if (!manifest) return undefined;
    const hasWords = [...walkNodes(manifest.children)].some(({ node }) => node.kind === 'text');
    if (!hasWords) return { manifest };
    const texts = await this.textsOf(hash)
      .then((key) => read(key) as Promise<PsdTexts>)
      .catch(unlessBroken);
    return { manifest, texts };
  }

  /**
   * How the layers were in the version of this number. It has a `hash` as long as its pictures can
   * be asked for. Nothing when nobody knows them any more.
   */
  async layersAt(
    { id }: PsdAsset,
    number: number,
  ): Promise<{ layers: PsdLayers; hash?: string } | undefined> {
    const found = await this.versions.find(id, number);
    if (!found) return undefined;
    if ('layers' in found)
      return found.layers ? { layers: JSON.parse(found.layers) as PsdLayers } : undefined;
    const layers = await this.layersOf(found.hash);
    return layers && { layers, hash: found.hash };
  }

  /**
   * Gives pictures of layers to design files, which keep them even when the PSD is deleted for
   * good. Returns those that are not here or cannot be kept.
   */
  async keepPictures(
    hash: string,
    pictures: readonly string[],
    blobs: BlobStore,
  ): Promise<string[]> {
    const missing: string[] = [];
    await eachOf([...new Set(pictures)], KEPT_AT_ONCE, async (picture) => {
      if (await blobs.find(picture)) return;
      const stored = await this.storage.objects.read(this.storage.picture(hash, picture));
      try {
        if (stored) await blobs.save(stored.stream, picture);
        else missing.push(picture);
      } catch (error) {
        if (!(error instanceof BlobError)) throw error;
        missing.push(picture);
      }
    });
    return missing;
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
    const entries = await this.db.transaction(async (tx) => {
      const deleted = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(lt(projects.deletedAt, before))
        .orderBy(projects.id)
        .for('update');
      const tops = deleted.map(({ id }) => id);
      // What is in them goes as well, whether it was deleted on its own or not.
      const folders = [...new Set([...tops, ...(await foldersBelow(tx, tops))])];
      const isOld = or(lt(psdAssets.deletedAt, before), inArray(psdAssets.projectId, folders));
      const old = tx.select({ id: psdAssets.id }).from(psdAssets).where(isOld);
      const versions = await tx
        .select({ hash: psdVersions.hash })
        .from(psdVersions)
        .where(inArray(psdVersions.assetId, old));
      const designs = await tx
        .select({ hash: psdDesigns.baseHash })
        .from(psdDesigns)
        .where(inArray(psdDesigns.assetId, old));
      const gone = await tx.delete(psdAssets).where(isOld).returning({ hash: psdAssets.hash });
      await this.versions.leave(
        tx,
        [...gone, ...versions, ...designs].map(({ hash }) => hash),
      );
      await tx.delete(projects).where(inArray(projects.id, folders));
      return gone.length;
    });
    return { entries, originals: await this.versions.removeUnused() };
  }

  // ---- Helpers

  private announce(asset: PsdAsset): PsdAsset {
    this.changed(asset.projectId);
    this.queue.wake();
    return asset;
  }

  /** Nothing in a folder that is gone, because nothing can be saved there. Adding a file says so. */
  private async findByName(projectId: string, name: string): Promise<PsdAsset | undefined> {
    const rows = await this.db
      .select()
      .from(psdAssets)
      .where(and(eq(psdAssets.projectId, projectId), eq(psdAssets.name, name), isThere));
    return rows[0];
  }

  private async insert({ userId, ...file }: NewPsd): Promise<PsdAsset | undefined> {
    const { hash, size } = file;
    return this.versions.withContent({ hash, userId }, async (tx) => {
      // The folder may have been deleted while the file was on its way.
      await holdFolder(tx, file.projectId);
      const [asset] = await tx
        .insert(psdAssets)
        .values({ ...file, uploadedBy: userId })
        .returning();
      await tx
        .insert(psdVersions)
        .values({ assetId: asset!.id, number: 1, hash, size, source: 'upload', createdBy: userId });
      return asset;
    });
  }
}
