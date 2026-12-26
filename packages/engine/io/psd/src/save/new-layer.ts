import { writePsdUint8Array, type Justification, type Layer, type TextStyle } from 'ag-psd';
import { PsdError, type PsdHeader } from '../limits.js';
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
    imageData: { width, height, data: new Uint8ClampedArray(pixels.data) },
    ...(text && { text: describeText(text.layer, text.frames, textPlace) }),
  };
  const bytes = writePsdUint8Array(
    { width: 1, height: 1, children: [layer] },
    { psb: isLarge, noBackground: true },
  );
  const { records } = readStructure(bytes);
  const [record] = records;
  if (!record || records.length !== 1) throw new PsdError('The new layer cannot be written');
  renameRecord(record, name);
  return record;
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
    paragraphStyle: { justification: ALIGNMENTS[align] },
  };
}

function styleOf(run: TextLayer['runs'][number]): TextStyle {
  const { font, size, leading, tracking, color, scale, isUpperCase } = run;
  const [r, g, b, a] = color.map((channel) => channel * 255) as [number, number, number, number];
  return {
    ...{ font: { name: font, script: 0, type: 0, synthetic: 0 }, fontSize: size },
    ...{ autoLeading: false, leading, tracking, autoKerning: true, kerning: 0 },
    ...{ horizontalScale: scale[0], verticalScale: scale[1], fontCaps: isUpperCase ? 2 : 0 },
    fillColor: a === 255 ? { r, g, b } : { r, g, b, a },
  };
}
