import { PsdError } from '@design-studio/psd-io';
import { openPsd } from '@design-studio/psd-io/read';
import {
  editStructure,
  findItem,
  joined,
  readText,
  readTree,
  sameBytes,
  withText,
  within,
  writeStructure,
  type Item,
  type LayerRecord,
  type Matrix,
  type NewLayer,
  type PlacedPixels,
  type PsdEdit,
  type PsdStructure,
  type TextFrames,
  type TextLayer,
} from '@design-studio/psd-io/save';
import type { Baseline, PsdText } from './baseline.js';
import { only, siblingsOf } from './file.js';
import type { Notice } from './notices.js';
import type { Ref } from './order.js';
import { copyRef, type Plan, type PsdStep } from './plan.js';

type Drawn = { pixels: PlacedPixels; frames: TextFrames; bottom?: number };
/** Draws what a PSD needs pixels of. A `PsdError` tells people why something cannot be drawn. */
export type LayerPainter = {
  /** Draws a layer of the design file. Nothing when it has nothing to see. */
  picture(node: string): Promise<PlacedPixels | undefined>;
  /** Turns a text of the design file into one for Photoshop. */
  text(node: string): Promise<(Drawn & { layer: TextLayer }) | undefined>;
  /** Draws a text of the PSD, without its effects. `bottom` is where a box has to end that is too low. */
  words(text: TextLayer): Promise<Drawn | undefined>;
  resized(pixels: PlacedPixels, matrix: Matrix): PlacedPixels | undefined;
};
type WordPainter = Pick<LayerPainter, 'words'>;
export type NewLayers = {
  /** By the layer of the design file. */
  layers: Map<string, Pick<NewLayer, 'pixels' | 'text'>>;
  /** What only turned out while they were drawn. */
  notices: Notice[];
};

const DOT: PlacedPixels = { x: 0, y: 0, width: 1, height: 1, data: new Uint8ClampedArray(4) };

/** Draws all new layers, before anything is changed. */
export async function drawNewLayers(
  steps: readonly PsdStep[],
  painter: LayerPainter,
): Promise<NewLayers> {
  const layers: NewLayers['layers'] = new Map();
  const notices: Notice[] = [];
  for (const step of steps) {
    if (step.type !== 'add') continue;
    const { node, name } = step;
    if (step.as === 'text')
      try {
        const drawn = await painter.text(node);
        if (drawn) {
          const { pixels, layer, frames } = drawn;
          layers.set(node, { pixels, text: { layer, frames } });
          continue;
        }
      } catch (error) {
        if (!(error instanceof PsdError)) throw error;
        notices.push({ kind: 'text-picture', layer: name, reason: `${error.message}.` });
      }
    layers.set(node, { pixels: (await painter.picture(node)) ?? DOT });
  }
  return { layers, notices };
}

/**
 * Does to a PSD what a plan says. Returns the numbers that the new layers got. Settings that a
 * plan did not mention stay the bytes that they were.
 */
export async function carryOut(
  file: PsdStructure,
  { steps }: Plan,
  { layers }: NewLayers,
  painter: LayerPainter,
): Promise<(ref: Ref) => number | undefined> {
  const numbers = new Map<string, number>();
  const numberOf = (ref: Ref) => (typeof ref === 'number' ? ref : numbers.get(ref));
  const idOf = (ref: Ref) => {
    const id = numberOf(ref);
    if (id === undefined) throw new Error(`The new layer ${ref} has no number`);
    return id;
  };
  const orNull = (ref: Ref | null) => (ref === null ? null : idOf(ref));
  const itemOf = (id: number): Item => {
    const place = findItem(readTree(file.records), id);
    if (!place) throw new PsdError(`The PSD has no layer with the number ${id}`);
    return place.item;
  };

  const toEdit = async (step: PsdStep): Promise<PsdEdit> => {
    switch (step.type) {
      case 'add': {
        const layer = { name: step.name, ...layers.get(step.node)! };
        return { type: 'add', layer, parent: orNull(step.parent), above: orNull(step.above) };
      }
      case 'group':
      case 'place':
      case 'copy': {
        const target = { parent: orNull(step.parent), above: orNull(step.above) };
        if (step.type === 'group') return { type: 'group', name: step.name, ...target };
        if (step.type === 'place')
          return { type: 'place', id: step.id, withClipped: true, ...target };
        return { type: 'copy', id: step.source, withClipped: step.withClipped, ...target };
      }
      case 'text': {
        const id = idOf(step.id);
        return textEdit(id, readText(itemOf(id).record), step.text, painter);
      }
      case 'transform': {
        const id = idOf(step.id);
        return {
          type: 'transform',
          id,
          matrix: step.matrix,
          pixels: await resized(id, step.matrix),
        };
      }
      case 'delete':
        return step;
      default:
        return { ...step, id: idOf(step.id) };
    }
  };
  /** Letters are drawn again when that is possible. Everything else is made softer or smaller. */
  const resized = async (id: number, matrix: Matrix): Promise<PlacedPixels> => {
    const { record } = itemOf(id);
    if (record.blocks.some(({ key }) => key === 'TySh'))
      try {
        const text = readText(record);
        const drawn = await painter.words({ ...text, matrix: multiply(matrix, text.matrix) });
        // With a box that is too low, Photoshop shows fewer lines than were drawn.
        if (drawn && drawn.bottom === undefined) return drawn.pixels;
      } catch (error) {
        if (!(error instanceof PsdError)) throw error;
      }
    const [layer] = openPsd(
      joined(writeStructure(only(file, [id]), { isForDrawing: true })),
    ).layers;
    const pixels = layer?.read();
    if (!pixels) return DOT;
    const { x, y } = layer!.box;
    return painter.resized({ ...pixels, x, y }, matrix) ?? DOT;
  };

  for (const step of steps) {
    // The numbers of a copy come in the order of the layers that it was made of.
    const sources = step.type === 'copy' ? sourcesOf(file, step.source, step.withClipped) : [];
    const added = editStructure(file, [await toEdit(step)]);
    if (step.type === 'add' || step.type === 'group') numbers.set(step.node, added[0]!);
    if (step.type === 'copy')
      sources.forEach((id, index) => numbers.set(copyRef(step.node, id), added[index]!));
  }
  return numberOf;
}

async function textEdit(
  id: number,
  before: TextLayer,
  text: string,
  painter: WordPainter,
): Promise<PsdEdit> {
  const drawn = await painter.words(withText(before, text));
  if (!drawn) throw new PsdError('A text needs at least one letter. Delete the layer instead');
  return { type: 'text', id, text, ...drawn };
}

function sourcesOf(file: PsdStructure, id: number, withClipped: boolean): number[] {
  const place = findItem(readTree(file.records), id);
  if (!place) throw new PsdError(`The PSD has no layer with the number ${id}`);
  const { siblings, index } = place;
  let end = index + 1;
  while (withClipped && siblings[end]?.record.clipping) end += 1;
  return siblings.slice(index, end).flatMap((item) => [...within(item)].map((each) => each.id));
}

const multiply = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  ...([a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j] as const),
  ...([a * k + c * l + e, b * k + d * l + f] as const),
];

/**
 * The layers of one picture of the design file on their own, saying something else. Nothing is
 * kept that is not needed to draw them.
 */
export async function withWords(
  file: PsdStructure,
  { members, texts }: { members: readonly number[]; texts: readonly PsdText[] },
  words: Readonly<Record<string, string>>,
  painter: WordPainter,
): Promise<PsdStructure> {
  const part: PsdStructure = { ...only(file, members), globals: [] };
  for (const { id, key, name, text, reason } of texts) {
    const now = words[key] ?? text;
    if (now === text) continue;
    if (reason) throw new PsdError(`The words of “${name}” cannot be changed. ${reason}`);
    const { record } = findItem(readTree(part.records), id)!.item;
    editStructure(part, [await textEdit(id, readText(record), now, painter)]);
  }
  return part;
}

/**
 * Compares a file that was read again with what was meant to be saved. `original` is the file
 * from before, whose untouched layers have to be there byte for byte.
 */
export function checkSaved(
  saved: PsdStructure,
  {
    original,
    meant,
    steps,
    baseline,
  }: {
    original: PsdStructure;
    meant: PsdStructure;
    steps: readonly PsdStep[];
    baseline: Baseline;
  },
): void {
  const fail = (what: string) => {
    throw new Error(`The saved file is not what was meant: ${what}`);
  };
  if (JSON.stringify(siblingsOf(saved)) !== JSON.stringify(siblingsOf(meant))) fail('order');
  const now = readTree(saved.records);
  const before = readTree(original.records);
  const isTouched = new Set(
    steps.flatMap((step) => {
      if (!('id' in step) || typeof step.id !== 'number' || step.type === 'place') return [];
      const item = findItem(before, step.id)?.item;
      return item ? [...within(item)].map(({ id }) => id) : [];
    }),
  );
  for (const root of before)
    for (const { id, record } of within(root)) {
      const found = findItem(now, id)?.item;
      if (found && !isTouched.has(id) && !isSameLayer(record, found.record)) fail(`layer ${id}`);
    }
  for (const { members, shown, visible, texts } of baseline.entries) {
    for (const id of members) if (!findItem(now, id)) fail(`layer ${id} is missing`);
    for (const id of shown)
      if (((findItem(now, id)!.item.record.flags & HIDDEN) === 0) !== visible) fail(`eye of ${id}`);
    for (const { id, text, reason } of texts)
      if (!reason && readText(findItem(now, id)!.item.record).text !== text) fail(`words of ${id}`);
  }
}

const HIDDEN = 2;

/** Without what the document says about a layer because of the others around it. */
function isSameLayer(a: LayerRecord, b: LayerRecord): boolean {
  const settings = ({ box, opacity, flags, channels, blocks }: LayerRecord) =>
    JSON.stringify([
      box,
      opacity,
      flags,
      channels.map(({ id }) => id),
      blocks.map(({ key }) => key),
    ]);
  const parts = ({ blend, mask, ranges, shortName, channels, blocks }: LayerRecord) => [
    ...[blend, mask, ranges, shortName],
    ...channels.map(({ data }) => data),
    ...blocks.map(({ content }) => content),
  ];
  const others = parts(b);
  return settings(a) === settings(b) && parts(a).every((part, at) => sameBytes(part, others[at]!));
}
