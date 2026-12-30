import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { DocumentStore, NodeProperties } from '@design-studio/document';
import {
  applyDraft,
  isUnchanged,
  planSave,
  type Baseline,
  type Draft,
  type NoticeGroup,
  type PsdText,
  type Refusal,
} from '@design-studio/psd-design';
import type { DrawnPicture } from '@design-studio/psd-design/server';
import type { Database } from '../../db/index.js';
import { files as designFiles, type User } from '../../db/schema.js';
import type { RoomManager } from '../../sync/room-manager.js';
import { StorageError } from '../../storage/index.js';
import type { BlobStore } from '../blobs/index.js';
import type { FileService } from '../files/service.js';
import type { PsdLibrary } from '../psd-library/index.js';
import { ProcessingError, runWorker, type WorkerLimits } from '../psd-library/run-worker.js';
import { MANIFEST_FILE } from '../psd-library/storage.js';
import { psdAssets, type PsdAsset } from '../psd-library/tables.js';
import type { Person } from '../psd-library/team.js';
import { MissingContentError } from '../psd-library/versions.js';
import type { Fonts } from './drawing.js';
import type { FontIndex } from './fonts.js';
import { psdDesigns, type PsdDesign } from './tables.js';
import { BASELINE_FILE, DESIGN_FILE, type SaveStep } from './tasks.js';

export type DesignsOptions = {
  db: Database;
  library: PsdLibrary;
  rooms: RoomManager;
  files: FileService;
  blobs: BlobStore;
  fonts: FontIndex;
  /** The folder with the fonts that come with the app. */
  bundledFonts: string;
  limits: WorkerLimits;
  log: { error: (...args: any[]) => void };
};

/** Why something cannot be done now. The message is for the person who tried it. */
export class DesignError extends Error {
  constructor(
    readonly code: 'not_ready' | 'busy' | 'newer_version' | 'gone' | 'nothing_to_take',
    message: string,
  ) {
    super(message);
  }
}

export type OpenedDesign = { fileId: string; isNew: boolean };
export type SaveJob = { id: string; by: Person; step: SaveStep | 'waiting' };
/** How a save ended. */
export type SaveOutcome = { id: string } & (
  | { type: 'saved'; version: number; isConflict: boolean }
  /** Somebody has to read this first, and then say yes by sending `digest`. */
  | { type: 'ask'; notices: NoticeGroup[]; digest: string }
  | { type: 'refused'; refusals: Refusal[] }
  | { type: 'failed'; message: string }
);
export type DesignState = {
  psd: { id: string; projectId: string; name: string; isGone: boolean };
  /** The version the design is based on. */
  base: { hash: string; version: number };
  /** Missing when the page has it already. */
  baseline?: Baseline;
  /** The current version of the PSD, when the design is not based on it. */
  newer?: { version: number; by: Person | null; isReady: boolean };
  saved?: { by: Person | null; at: Date };
  job?: SaveJob;
  outcome?: SaveOutcome;
};
type SaveWishes = { agreed: string | null; beside: boolean };

const UNIQUE_VIOLATION = '23505';
const NEWS = 'psd_design';
const GONE = 'This PSD is not in the library any more. Ask somebody to restore it there first.';

export const designName = (fileName: string) => fileName.replace(/\.(psd|psb)$/i, '') || fileName;

/** The design files that belong to PSDs, and everything that goes from one to the other. */
export class PsdDesigns {
  private readonly db: Database;
  private readonly creating = new Map<string, Promise<OpenedDesign>>();
  private readonly catchingUp = new Map<string, Promise<void>>();
  private readonly jobs = new Map<string, SaveJob>();
  private readonly outcomes = new Map<string, SaveOutcome>();
  /** Work that changes what a file is based on, one after the other. */
  private readonly lanes = new Map<string, Promise<unknown>>();
  private readonly stopping = new AbortController();
  private stopListening = () => {};

  constructor(private readonly options: DesignsOptions) {
    this.db = options.db;
  }

  async start(): Promise<void> {
    await this.recover();
    this.stopListening = this.options.library.onChange(({ projectId, others = [], comments }) => {
      if (!comments) this.inBackground(this.follow([projectId, ...others]));
    });
  }

  async stop(): Promise<void> {
    this.stopListening();
    this.stopping.abort();
    await Promise.allSettled([...this.lanes.values(), ...this.catchingUp.values()]);
  }

  async ofFile(fileId: string): Promise<PsdDesign | undefined> {
    return this.find(eq(psdDesigns.fileId, fileId));
  }

  // ---- Opening

  /** The design file of a PSD. It is made when nobody has opened it before. */
  async open(asset: PsdAsset, user: User): Promise<OpenedDesign> {
    const known = await this.find(eq(psdDesigns.assetId, asset.id));
    if (known) return { fileId: known.fileId, isNew: false };
    let making = this.creating.get(asset.id);
    if (!making) {
      making = this.create(asset, user).finally(() => this.creating.delete(asset.id));
      this.creating.set(asset.id, making);
    }
    return making;
  }

  private async create(asset: PsdAsset, user: User): Promise<OpenedDesign> {
    const { files, rooms } = this.options;
    const draft = await this.draftOf(asset);
    const name = designName(asset.name);
    const file = await files.create(user.id, name);
    try {
      await rooms.change(
        file.id,
        'psd-design',
        (doc) => applyDraft(doc, draft, { page: pageOf(doc), name }),
        async (tx, baseline) => {
          // The whole team works in it, whatever was chosen since it was made.
          await tx.update(designFiles).set({ isPrivate: false }).where(eq(designFiles.id, file.id));
          await tx.insert(psdDesigns).values({
            ...{ assetId: asset.id, fileId: file.id, baseline },
            ...{ baseHash: asset.hash, baseVersion: asset.version },
          });
        },
      );
      return { fileId: file.id, isNew: true };
    } catch (error) {
      await files.remove(file.id);
      await rooms.closeFile(file.id);
      // Another server made one at the same moment.
      const other = isTaken(error) && (await this.find(eq(psdDesigns.assetId, asset.id)));
      if (other) return { fileId: other.fileId, isNew: false };
      throw error;
    }
  }

  /** Describes the current version of a PSD, and stores the pictures that it needs. */
  private async draftOf(asset: PsdAsset): Promise<Draft> {
    const { library, blobs, limits } = this.options;
    const { hash } = asset;
    if (!(await library.hasPictures(asset)))
      throw new DesignError('not_ready', 'This PSD is still being processed. Try again shortly.');
    const original = await library.storage.openOriginal(hash);
    const layers = await library.storage.openForDesign(hash);
    try {
      if (!original || !layers) throw new ProcessingError('The original file is missing');
      const { draft, pictures } = await runWorker(
        {
          ...{ type: 'design', source: original.path, hash, folder: layers.path },
          ...{ manifest: MANIFEST_FILE, target: original.draft },
        },
        limits,
        this.stopping.signal,
      );
      for (const picture of pictures)
        await blobs.save(createReadStream(join(original.draft, picture)), picture);
      const drawn = new Set(pictures);
      const stored = picturesIn(draft.nodes).filter((picture) => !drawn.has(picture));
      const missing = await library.keepPictures(hash, stored, blobs);
      if (missing.length > 0)
        throw new ProcessingError('Some layers are too large for a design file');
      return draft;
    } finally {
      await original?.release();
      await layers?.release();
    }
  }

  // ---- What everybody sees

  async state(design: PsdDesign, known?: string): Promise<DesignState | undefined> {
    const { library } = this.options;
    const { fileId, assetId, baseHash, baseVersion, savedBy, savedAt } = design;
    const [asset] = await this.db.select().from(psdAssets).where(eq(psdAssets.id, assetId));
    if (!asset) return undefined;
    const isGone = !(await library.get(assetId));
    const isNewer = !isGone && asset.hash !== baseHash;
    const names = await library.team.names([savedBy, asset.uploadedBy]);
    return {
      psd: { id: assetId, projectId: asset.projectId, name: asset.name, isGone },
      base: { hash: baseHash, version: baseVersion },
      ...(known !== baseHash && { baseline: await this.withFonts(design.baseline) }),
      ...(isNewer && {
        newer: {
          version: asset.version,
          by: names.get(asset.uploadedBy ?? '') ?? null,
          isReady: asset.status === 'ready',
        },
      }),
      ...(savedAt && { saved: { by: names.get(savedBy ?? '') ?? null, at: savedAt } }),
      job: this.jobs.get(fileId),
      outcome: this.outcomes.get(fileId),
    };
  }

  /** Whether words can be changed also depends on the fonts of this computer. */
  private async withFonts(baseline: Baseline): Promise<Baseline> {
    const known = await this.options.fonts.find(fontsIn(baseline));
    const judge = (text: PsdText): PsdText => {
      const missing = text.fonts.filter((font) => !known[font]);
      if (text.reason || missing.length === 0) return text;
      return { ...text, reason: `The server does not have the font ${missing.join(', ')}.` };
    };
    const entries = baseline.entries.map((entry) =>
      entry.texts.length > 0 ? { ...entry, texts: entry.texts.map(judge) } : entry,
    );
    return { ...baseline, entries };
  }

  private tell(fileId: string, news: { step?: SaveStep } = {}): void {
    this.options.rooms.announce(fileId, NEWS, news);
  }

  // ---- Words

  /** Draws a layer again that says something else. Nothing is saved but the picture. */
  async words(
    { baseline, baseHash }: PsdDesign,
    layer: { node: string; link: number },
    words: Record<string, string>,
  ): Promise<DrawnPicture> {
    const { library, blobs, limits } = this.options;
    const { entries } = baseline;
    const entry =
      entries.find(({ node }) => node === layer.node) ??
      entries.find(({ link }) => link === layer.link);
    if (!entry || (entry.kind !== 'layer' && entry.kind !== 'merged'))
      throw new ProcessingError('This text does not belong to the PSD any more');
    const { kind, members, texts } = entry;
    const fonts = await this.fontsFor(texts.flatMap((text) => text.fonts));
    return this.inLane('words', async () => {
      const original = await library.storage.openOriginal(baseHash);
      if (!original) throw new ProcessingError(BASE_IS_GONE);
      try {
        const task = { type: 'words', source: original.path, target: original.draft } as const;
        const { picture } = await runWorker(
          { ...task, layer: { kind, members, texts }, words, fonts },
          limits,
          this.stopping.signal,
        );
        await blobs.save(createReadStream(join(original.draft, picture.hash)), picture.hash);
        return picture;
      } finally {
        await original.release();
      }
    });
  }

  private async fontsFor(names: Iterable<string>): Promise<Fonts> {
    const { fonts, bundledFonts } = this.options;
    return { named: await fonts.find(names), bundled: bundledFonts };
  }

  // ---- Saving

  /** Starts to save the design into its PSD. How it ends is part of the state then. */
  async save(design: PsdDesign, user: User, wishes: SaveWishes): Promise<SaveJob> {
    const { fileId, assetId, baseHash } = design;
    if (this.jobs.has(fileId))
      throw new DesignError('busy', 'Somebody is saving this design right now.');
    const by = { id: user.id, name: user.name };
    const job: SaveJob = { id: crypto.randomUUID(), by, step: 'waiting' };
    this.jobs.set(fileId, job);
    try {
      const asset = await this.options.library.get(assetId);
      if (!asset) throw new DesignError('gone', GONE);
      if (asset.hash !== baseHash && !wishes.beside)
        throw new DesignError('newer_version', `Version ${asset.version} was saved meanwhile.`);
    } catch (error) {
      this.jobs.delete(fileId);
      throw error;
    }
    this.tell(fileId);
    const work = this.inLane('save', () =>
      this.inLane(fileId, () => this.carryOut(fileId, job, user, wishes)),
    )
      .catch((error: unknown): SaveOutcome => {
        const { message, cause } = error as Error;
        this.options.log.error({ event: 'psd_save_failed', file: fileId, error: message, cause });
        return { id: job.id, type: 'failed', message: explain(error) };
      })
      .then((outcome) => {
        this.jobs.delete(fileId);
        this.outcomes.set(fileId, outcome);
        this.tell(fileId);
        // Saved beside a newer version, or the PSD changed while this was running.
        if (outcome.type === 'saved') this.catchUpSoon(fileId);
      });
    this.inBackground(work);
    return job;
  }

  private async carryOut(
    fileId: string,
    job: SaveJob,
    user: User,
    { agreed, beside }: SaveWishes,
  ): Promise<SaveOutcome> {
    const { library, rooms, blobs, limits } = this.options;
    const { id } = job;
    // It may have changed while this was waiting.
    const design = await this.ofFile(fileId);
    const asset = design && (await library.get(design.assetId));
    if (!asset) return { id, type: 'failed', message: GONE };
    const { baseline, baseHash, baseVersion } = design;
    if (asset.hash !== baseHash && !beside)
      return { id, type: 'failed', message: `Version ${asset.version} was saved meanwhile.` };
    const now = await rooms.read(fileId, (doc) => {
      const plan = planSave(doc, baseline);
      const added = plan.steps.flatMap((step) => (step.type === 'add' ? [step.node] : []));
      return { plan, document: doc.snapshot(), pictures: picturesOf(doc, added) };
    });
    if (now.plan.refusals.length > 0) return { id, type: 'refused', refusals: now.plan.refusals };
    if (isUnchanged(now.plan))
      return { id, type: 'saved', version: baseVersion, isConflict: false };

    const { storage } = library;
    const original = await storage.openOriginal(baseHash);
    if (!original) return { id, type: 'failed', message: `${BASE_IS_GONE}.` };
    const pictures = await storage.openOriginals(now.pictures);
    try {
      if (!pictures)
        throw new ProcessingError('A picture of the design has not arrived yet. Try again shortly');
      const folder = original.draft;
      await writeFile(join(folder, DESIGN_FILE), now.document);
      await writeFile(join(folder, BASELINE_FILE), JSON.stringify(baseline));
      const target = join(folder, 'saved');
      const result = await runWorker(
        {
          ...{ type: 'save', source: original.path, folder, target, agreed },
          ...{ pictures: pictures.path, fonts: await this.fontsFor(fontsIn(baseline)) },
        },
        limits,
        this.stopping.signal,
        (step) => {
          job.step = step;
          this.tell(fileId, { step });
        },
      );
      if ('refusals' in result) return { id, type: 'refused', refusals: result.refusals };
      if ('notices' in result) return { id, type: 'ask', ...result };
      const { hash } = await blobs.save(createReadStream(target), result.hash);
      const saved = await this.publish(design, asset, user, { ...result, hash });
      return { id, type: 'saved', ...saved };
    } finally {
      await pictures?.release();
      await original.release();
    }
  }

  /** Makes a version of what was written, on the same way as files from computers. */
  private async publish(
    { fileId, baseHash }: PsdDesign,
    asset: PsdAsset,
    { id: userId }: User,
    { hash, size, baseline }: { hash: string; size: number; baseline: Baseline },
  ): Promise<{ version: number; isConflict: boolean }> {
    const { library } = this.options;
    const isThis = eq(psdDesigns.fileId, fileId);
    await this.db.update(psdDesigns).set({ pending: { hash, baseline, userId } }).where(isThis);
    try {
      const basis = { base: baseHash, older: [] };
      const file = { hash, size, userId, source: 'design' } as const;
      const saved = await library.addVersion(asset, file, basis);
      if (!saved) throw new ProcessingError(GONE.slice(0, -1));
      const { number, isConflict, createdAt } = saved.version;
      await this.finishSave(fileId, baseHash, { hash, baseline, userId }, number, createdAt);
      return { version: number, isConflict };
    } catch (error) {
      await this.dropPending(fileId, hash);
      throw error;
    }
  }

  private async finishSave(
    fileId: string,
    before: string,
    { hash, baseline, userId }: { hash: string; baseline: Baseline; userId: string },
    version: number,
    savedAt: Date,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(psdDesigns)
        .set({
          ...{ baseHash: hash, baseVersion: version, baseline, pending: null },
          ...{ savedBy: userId, savedAt },
        })
        .where(eq(psdDesigns.fileId, fileId));
      await this.options.library.versions.leave(tx, [before]);
    });
  }

  private async dropPending(fileId: string, hash: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const isThis = eq(psdDesigns.fileId, fileId);
      await tx.update(psdDesigns).set({ pending: null }).where(isThis);
      await this.options.library.versions.leave(tx, [hash]);
    });
  }

  /** Finds out what became of saves that were running when the server stopped. */
  private async recover(): Promise<void> {
    const open = await this.db.select().from(psdDesigns).where(isNotNull(psdDesigns.pending));
    for (const { fileId, assetId, baseHash, pending } of open) {
      const versions = await this.options.library.versions.list(assetId);
      const made = versions.find(({ hash }) => hash === pending!.hash);
      if (made) await this.finishSave(fileId, baseHash, pending!, made.number, made.createdAt);
      else await this.dropPending(fileId, pending!.hash);
    }
  }

  // ---- Newer versions of the PSD

  /** Something in these folders is different. Only files that somebody looks at have to know. */
  private async follow(projectIds: string[]): Promise<void> {
    const rows = await this.db
      .select({ fileId: psdDesigns.fileId })
      .from(psdDesigns)
      .innerJoin(psdAssets, eq(psdAssets.id, psdDesigns.assetId))
      .where(inArray(psdAssets.projectId, projectIds));
    for (const { fileId } of rows) {
      if (!this.options.rooms.isInUse(fileId)) continue;
      this.tell(fileId);
      this.catchUpSoon(fileId);
    }
  }

  /** Moves on to the current version of the PSD, unless the design has changes of its own. */
  async catchUp(fileId: string): Promise<void> {
    let running = this.catchingUp.get(fileId);
    if (!running) {
      running = this.inLane(fileId, async () => {
        const found = await this.withNewer(fileId);
        if (!found) return;
        const { design, asset } = found;
        const isClean = (doc: DocumentStore) => isUnchanged(planSave(doc, design.baseline));
        if (!(await this.options.rooms.read(fileId, isClean))) return;
        await this.moveOn(design, asset, isClean);
      }).finally(() => this.catchingUp.delete(fileId));
      this.catchingUp.set(fileId, running);
    }
    return running;
  }

  catchUpSoon(fileId: string): void {
    this.inBackground(this.catchUp(fileId));
  }

  private async withNewer(fileId: string) {
    const design = await this.ofFile(fileId);
    const asset = design && (await this.options.library.get(design.assetId));
    if (!asset || asset.hash === design.baseHash || asset.status !== 'ready') return undefined;
    return { design, asset };
  }

  /**
   * Shows the current version of the PSD, whatever was changed. The changes stay in a design file
   * of their own, whose number is returned if there were any.
   */
  async takeCurrent({ fileId }: PsdDesign, user: User): Promise<string | undefined> {
    if (this.jobs.has(fileId))
      throw new DesignError('busy', 'Somebody is saving this design right now.');
    return this.inLane(fileId, async () => {
      const { library, rooms, files } = this.options;
      const design = await this.ofFile(fileId);
      const asset = design && (await library.get(design.assetId));
      if (!asset) throw new DesignError('gone', GONE);
      const isClean = await rooms.read(fileId, (doc) =>
        isUnchanged(planSave(doc, design.baseline)),
      );
      if (isClean && asset.hash === design.baseHash)
        throw new DesignError('nothing_to_take', 'The design shows this version already.');
      let copy: string | undefined;
      const draft = await this.draftOf(asset);
      if (!isClean) {
        const name = `${designName(asset.name)} (changes before version ${asset.version})`;
        const file = await files.create(user.id, name);
        await rooms.copyFile(fileId, file.id);
        copy = file.id;
      }
      await this.moveOn(design, asset, () => true, draft);
      return copy;
    });
  }

  private async moveOn(
    { fileId, baseline: before, baseHash }: PsdDesign,
    asset: PsdAsset,
    isAllowed: (doc: DocumentStore) => boolean,
    ready?: Draft,
  ): Promise<void> {
    const { rooms, library } = this.options;
    const draft = ready ?? (await this.draftOf(asset));
    const target = { frame: before.frame, name: designName(asset.name), before };
    const moved = await rooms.change(
      fileId,
      'psd-version',
      // Somebody may have changed something in the meantime.
      (doc) =>
        isAllowed(doc) ? applyDraft(doc, draft, { ...target, page: pageOf(doc) }) : undefined,
      async (tx, baseline) => {
        await tx
          .update(psdDesigns)
          .set({ baseHash: asset.hash, baseVersion: asset.version, baseline })
          .where(and(eq(psdDesigns.fileId, fileId), eq(psdDesigns.baseHash, baseHash)));
        await library.versions.leave(tx, [baseHash]);
      },
    );
    if (moved) this.tell(fileId);
  }

  /** The content that a deleted file was based on may not be needed any more. */
  async forget({ baseHash }: PsdDesign): Promise<void> {
    await this.options.library.versions.leave(this.db, [baseHash]);
  }

  // ---- Helpers

  private async find(isMeant: ReturnType<typeof eq>): Promise<PsdDesign | undefined> {
    return (await this.db.select().from(psdDesigns).where(isMeant))[0];
  }

  private inLane<T>(name: string, work: () => Promise<T>): Promise<T> {
    const result = (this.lanes.get(name) ?? Promise.resolve()).then(work);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.lanes.set(name, settled);
    void settled.then(() => {
      if (this.lanes.get(name) === settled) this.lanes.delete(name);
    });
    return result;
  }

  private inBackground(work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      if (error instanceof DesignError || this.stopping.signal.aborted) return;
      const { message, cause } = error as Error;
      this.options.log.error({ event: 'psd_design_failed', error: message, cause });
    });
  }
}

const BASE_IS_GONE = 'The version that this design was made from is gone. Take the current one';

/** Only messages that were written for people get to them. */
function explain(error: unknown): string {
  if (error instanceof StorageError)
    return 'Files cannot be reached right now. Try again in a moment.';
  if (error instanceof MissingContentError || !(error instanceof ProcessingError))
    return 'The design could not be saved. Nothing was changed in the PSD.';
  return `${error.message}.`;
}

const pageOf = (doc: DocumentStore) => doc.getChildren().find((id) => doc.typeOf(id) === 'PAGE')!;

const picturesIn = (nodes: Draft['nodes']): string[] =>
  nodes.flatMap(({ picture, children = [] }) => [
    ...(picture ? [picture] : []),
    ...picturesIn(children),
  ]);

const fontsIn = ({ entries }: Baseline) =>
  entries.flatMap(({ texts }) => texts.flatMap(({ fonts }) => fonts));

/** Every picture that new layers can need, also inside of the components they show. */
function picturesOf(doc: DocumentStore, added: readonly string[]): string[] {
  const hashes = new Set<string>();
  const add = (id: string) => {
    const { fills = [], strokes = [] } = (doc.getNode(id, false)?.properties ??
      {}) as Partial<NodeProperties>;
    for (const paint of [...fills, ...strokes.flatMap(paintsOfStroke)])
      if (paint.imageHash) hashes.add(paint.imageHash);
  };
  const addAll = (id: string) => {
    add(id);
    doc.getChildren(id).forEach(addAll);
  };
  added.forEach(addAll);
  if (added.length > 0)
    for (const id of doc.getNodeIds()) if (!doc.getProperty(id, 'psdLayer')) add(id);
  return [...hashes];
}

const paintsOfStroke = (stroke: object): NodeProperties['fills'] =>
  'paints' in stroke && Array.isArray(stroke.paints) ? stroke.paints : [];

function isTaken(error: unknown): boolean {
  const { code, cause } = error as { code?: string; cause?: { code?: string } };
  return (code ?? cause?.code) === UNIQUE_VIOLATION;
}
