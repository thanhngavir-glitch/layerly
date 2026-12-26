import { writePsdUint8Array, type Justification, type Layer, type TextStyle } from 'ag-psd';
import { PsdError, type PsdHeader } from '../limits.js';
import { made, missingTo } from './bytes.js';
import { setNumber } from './copy.js';
import type { PlacedPixels } from './pixels.js';
import { renameRecord } from './names.js';
import { readStructure, type LayerRecord } from './structure.js';
import type { TextFrames, TextLayer } from './text.js';

export type NewLayer = {
  name: string;
  pixels: PlacedPixels;
  opacity?: number;
  /** For a text that stays one in Photoshop. The pixels show it until Photoshop draws it again. */
  text?: { layer: TextLayer; frames: TextFrames };
};

/** Settings that do nothing. Photoshop writes them for every layer. */
const PLAIN_LAYER: Partial<Layer> = {
  ...{ blendClippendElements: true, blendInteriorElements: false, knockout: false },
  protected: { transparency: false, composite: false, position: false },
  ...{ layerColor: 'none', referencePoint: { x: 0, y: 0 } },
};
const PLAIN_TEXT: TextStyle = {
  ...{ fauxBold: false, fauxItalic: false, baselineShift: 0, fontBaseline: 0 },
  ...{ underline: false, strikethrough: false, ligatures: true, dLigatures: false },
  ...{ baselineDirection: 1, tsume: 0, styleRunAlignment: 2, language: 0, noBreak: false },
  ...{ strokeColor: { r: 0, g: 0, b: 0 }, yUnderline: 1, hindiNumbers: false, kashida: 1 },
};

const ALIGNMENTS: Record<TextLayer['align'], Justification> = {
  LEFT: 'left',
  RIGHT: 'right',
  CENTER: 'center',
  JUSTIFIED: 'justify-left',
};

/**
 * Makes a layer by writing a small document that only has this one, and taking it out of it. So
 * the many settings of a text are written by a library that Photoshop is known to understand.
 */
export function makeRecord(
  { name, pixels, opacity = 1, text }: NewLayer,
  id: number,
  textPlace: number,
  { isLarge }: PsdHeader,
): LayerRecord {
  const { x, y, width, height } = pixels;
  const layer: Layer = {
    ...{ id, name, opacity },
    ...{ left: x, top: y, right: x + width, bottom: y + height },
    ...PLAIN_LAYER,
    timestamp: Date.now() / 1000,
    imageData: { width, height, data: new Uint8ClampedArray(pixels.data) },
    ...(text && { text: describeText(text.layer, text.frames, textPlace) }),
  };
  const [record] = recordsOf(layer, 1, isLarge);
  renameRecord(record!, name);
  return record!;
}

/** Makes an open group with nothing in it that does not change how its layers are mixed. */
export function makeGroup(
  { name, opacity = 1 }: { name: string; opacity?: number },
  id: number,
  endId: number,
  { isLarge }: PsdHeader,
): { end: LayerRecord; record: LayerRecord } {
  const { protected: locks, layerColor, referencePoint } = PLAIN_LAYER;
  const group: Layer = {
    ...{ id, name, opacity, opened: true, blendMode: 'pass through', children: [] },
    ...{ protected: locks, layerColor, referencePoint, timestamp: Date.now() / 1000 },
  };
  const [end, record] = recordsOf(group, 2, isLarge);
  renameRecord(record!, name);
  setNumber(end!, endId);
  return { end: end!, record: record! };
}

function recordsOf(layer: Layer, count: number, isLarge: boolean): LayerRecord[] {
  const bytes = writePsdUint8Array(
    { width: 1, height: 1, children: [layer] },
    { psb: isLarge, noBackground: true },
  );
  const { records } = readStructure(bytes);
  if (records.length !== count) throw new PsdError('The new layer cannot be written');
  // Photoshop fills every block of a layer up to a multiple of four, inside its length.
  for (const record of records)
    record.blocks = record.blocks.map((block) => ({
      ...block,
      content: made((writer) => {
        writer.put(block.content);
        writer.zeros(missingTo(4, block.content.length));
      }),
    }));
  return records;
}

function describeText(
  { text, runs, align, matrix, box }: TextLayer,
  { bounds, ink }: TextFrames,
  index: number,
): Layer['text'] {
  const total = runs.reduce((all, { length }) => all + length, 0);
  if (total !== text.length) throw new PsdError('The styles of the text do not fit its characters');
  if (text.length === 0) throw new PsdError('A text cannot be empty');
  const pixels = (sides: TextFrames['ink']) => ({
    top: { value: sides.top, units: 'Points' as const },
    left: { value: sides.left, units: 'Points' as const },
    right: { value: sides.right, units: 'Points' as const },
    bottom: { value: sides.bottom, units: 'Points' as const },
  });
  return {
    ...{ text, index, transform: [...matrix], orientation: 'horizontal', antiAlias: 'sharp' },
    ...(box
      ? { shapeType: 'box', boxBounds: [box.left, box.top, box.right, box.bottom] }
      : { shapeType: 'point', pointBase: [0, 0] }),
    ...{ bounds: pixels(box ?? bounds), boundingBox: pixels(ink) },
    style: styleOf(runs[0]!),
    styleRuns: runs.map((run) => ({ length: run.length, style: styleOf(run) })),
    paragraphStyle: { justification: ALIGNMENTS[align], autoHyphenate: false },
  };
}

function styleOf(run: TextLayer['runs'][number]): TextStyle {
  const { font, size, leading, tracking, color, scale, isUpperCase } = run;
  const [r, g, b, a] = color.map((channel) => channel * 255) as [number, number, number, number];
  return {
    ...PLAIN_TEXT,
    ...{ font: { name: font, script: 0, type: 0, synthetic: 0 }, fontSize: size },
    ...{ autoLeading: false, leading, tracking, autoKerning: true, kerning: 0 },
    ...{ horizontalScale: scale[0], verticalScale: scale[1], fontCaps: isUpperCase ? 2 : 0 },
    fillColor: a === 255 ? { r, g, b } : { r, g, b, a },
  };
}
