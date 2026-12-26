/** What the process that reads PSDs does for design files. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DocumentStore } from '@design-studio/document';
import {
  groupNotices,
  planSave,
  settle,
  type Baseline,
  type Draft,
  type NoticeGroup,
  type PsdText,
  type Refusal,
} from '@design-studio/psd-design';
import {
  carryOut,
  checkSaved,
  draftOf,
  drawNewLayers,
  siblingsOf,
  withPictures as withDrawn,
  withWords,
  type DrawnPicture,
  type LayerPainter,
} from '@design-studio/psd-design/server';
import {
  PsdError,
  type DesignNode,
  type Pixels,
  type PsdManifest,
  type Rect,
} from '@design-studio/psd-io';
import { readStructure, writeStructure, type PsdStructure } from '@design-studio/psd-io/save';
import { composeArea, refreshPictures, type PixelShelf } from '@design-studio/psd-render';
import { loadCanvasKit } from '@design-studio/psd-render/node';
import { raw, withPictures } from '../psd-library/worker-pictures.js';
import { drawLayers, openLayerPainter, openWordPainter, type Fonts } from './drawing.js';

export const DESIGN_FILE = 'design.loro';
export const BASELINE_FILE = 'baseline.json';

export type SaveStep = 'reading' | 'drawing' | 'writing' | 'checking';
export type DesignTask =
  /** Describes a PSD for a design file, and draws what is one picture there. */
  | {
      type: 'design';
      /** The original, whose name is `hash`. */
      source: string;
      hash: string;
      /** With the manifest and the pictures it needs. */
      folder: string;
      manifest: string;
      /** Where new pictures go. */
      target: string;
    }
  /** Draws one picture again, saying something else. */
  | {
      type: 'words';
      source: string;
      layer: { kind: 'layer' | 'merged'; members: number[]; texts: PsdText[] };
      words: Record<string, string>;
      fonts: Fonts;
      target: string;
    }
  | {
      type: 'save';
      source: string;
      /** With the design file and what it had in common with the original. */
      folder: string;
      /** With the pictures of the design file. */
      pictures: string;
      fonts: Fonts;
      target: string;
      /** What the person has read and agreed to. */
      agreed: string | null;
    };
export type DesignResults = {
  design: { draft: Draft; pictures: string[] };
  words: { picture: DrawnPicture };
  save:
    | { refusals: Refusal[] }
    /** Nothing was written, because somebody has to read this first. */
    | { notices: NoticeGroup[]; digest: string }
    | { hash: string; size: number; baseline: Baseline };
};
type TaskOf<T extends DesignTask['type']> = DesignTask & { type: T };

const readBytes = async (path: string): Promise<Uint8Array> => {
  const file = await readFile(path);
  return new Uint8Array(file.buffer, file.byteOffset, file.byteLength);
};
const sha256 = (content: Uint8Array | string) => createHash('sha256').update(content).digest('hex');

/** Stores a picture under its hash, the way the blob store will name it. */
async function storePicture(
  { x, y, ...pixels }: Pixels & { x: number; y: number },
  folder: string,
): Promise<DrawnPicture> {
  const png = await raw(pixels).png().toBuffer();
  const hash = sha256(png);
  await writeFile(join(folder, hash), png);
  return { hash, box: { x, y, width: pixels.width, height: pixels.height } };
}

export async function makeDraft(task: TaskOf<'design'>): Promise<DesignResults['design']> {
  const { source, hash, folder, target } = task;
  const manifest = JSON.parse(await readFile(join(folder, task.manifest), 'utf8')) as PsdManifest;
  const parts = draftOf(manifest, await openForChanges(source));
  const ck = await loadCanvasKit();
  const drawn = new Map<DesignNode, DrawnPicture>();
  const pictures: string[] = [];
  for (const design of parts.designs.values()) {
    const { picture, x, y, width, height } = design;
    if (picture?.kind !== 'merged') continue;
    const area: Rect = { x, y, width, height };
    const pixels = await withPictures(ck, folder, picture.nodes, (image) =>
      composeArea(
        ck,
        picture.nodes,
        area,
        { image, isVisible: ({ visible }) => visible },
        { trim: true },
      ),
    );
    if (!pixels) continue;
    const stored = await storePicture(pixels, target);
    drawn.set(design, stored);
    pictures.push(stored.hash);
  }
  const draft = withDrawn(hash, parts, (design) => {
    const { picture, x, y, width, height } = design;
    if (picture?.kind !== 'stored') return drawn.get(design);
    return { hash: picture.hash, box: { x, y, width, height } };
  });
  return { draft, pictures };
}

/** A PSD that cannot be changed can still be shown, together with the reason. */
async function openForChanges(
  source: string,
): Promise<{ file: PsdStructure } | { problem: string }> {
  try {
    const file = readStructure(await readBytes(source));
    siblingsOf(file);
    return { file };
  } catch (error) {
    if (!(error instanceof PsdError)) throw error;
    return { problem: `${error.message}.` };
  }
}

export async function drawWords(task: TaskOf<'words'>): Promise<DesignResults['words']> {
  const { source, layer, words, fonts, target } = task;
  const ck = await loadCanvasKit();
  const file = readStructure(await readBytes(source));
  const changed = await withWords(file, layer, words, openWordPainter(ck, fonts));
  const pixels = await drawLayers(ck, changed, layer.kind);
  if (!pixels) throw new PsdError('There is nothing to see in this text');
  return { picture: await storePicture(pixels, target) };
}

const encodeJpeg = async (pixels: Pixels) =>
  new Uint8Array(await raw(pixels).removeAlpha().jpeg({ quality: 85 }).toBuffer());

/** The folder is removed together with everything else that belongs to this task. */
function shelfIn(folder: string): PixelShelf {
  const pathOf = (name: string) => join(folder, `pixels-${name}`);
  return {
    put: (name, data) => writeFile(pathOf(name), data),
    take: (name) => {
      const file = readFileSync(pathOf(name));
      return new Uint8ClampedArray(file.buffer, file.byteOffset, file.byteLength);
    },
  };
}

/**
 * Writes the PSD again with everything that is different in the design file. The result is read
 * once more and compared before anybody gets it.
 */
export async function saveDesign(
  task: TaskOf<'save'>,
  onStep: (step: SaveStep) => void,
): Promise<DesignResults['save']> {
  const { source, folder, pictures, fonts, target, agreed } = task;
  onStep('drawing');
  const design = await readBytes(join(folder, DESIGN_FILE));
  const baseline = JSON.parse(await readFile(join(folder, BASELINE_FILE), 'utf8')) as Baseline;
  const store = DocumentStore.fromSnapshot(design);
  const plan = planSave(store, baseline);
  if (plan.refusals.length > 0) return { refusals: plan.refusals };
  const ck = await loadCanvasKit();
  const { frame } = baseline;
  const painter: LayerPainter = openLayerPainter(ck, fonts, {
    ...{ store: DocumentStore.fromSnapshot(design), frame, pictures },
  });
  const layers = await drawNewLayers(plan.steps, painter);
  const notices = groupNotices([...plan.notices, ...layers.notices]);
  const digest = sha256(JSON.stringify(notices));
  if (notices.length > 0 && digest !== agreed) return { notices, digest };

  onStep('reading');
  const bytes = await readBytes(source);
  const file = readStructure(bytes);
  onStep('writing');
  const numberOf = await carryOut(file, plan, layers, painter);
  const original = readStructure(bytes);
  await refreshPictures(ck, original, file, encodeJpeg, shelfIn(folder));
  const { hash, size } = await writeParts(target, writeStructure(file));

  onStep('checking');
  const saved = readStructure(await readBytes(target));
  const siblings = siblingsOf(saved);
  const after = settle(store, baseline, plan, { hash, numberOf, siblings });
  checkSaved(saved, { original, meant: file, steps: plan.steps, baseline: after });
  return { hash, size, baseline: after };
}

async function writeParts(path: string, parts: readonly Uint8Array[]) {
  const hash = createHash('sha256');
  let size = 0;
  const file = await open(path, 'w');
  try {
    for (const part of parts) {
      hash.update(part);
      size += part.length;
      await file.writeFile(part);
    }
  } finally {
    await file.close();
  }
  return { hash: hash.digest('hex'), size };
}
