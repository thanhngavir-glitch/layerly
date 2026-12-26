import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  writePsdUint8Array,
  type ImageResources,
  type Layer,
  type LinkedFile,
  type PixelData,
} from 'ag-psd';

const CODES = ['F01', 'F03', 'F23', 'F33', 'F36', 'F42', 'F43', 'F48'] as const;
export type Sample = { code: string; path: string };

/**
 * Real documents for the tests, which are private and never part of the repository. They are
 * known by code only: PSD_SAMPLES_DIR is their folder, and each line of PSD_SAMPLES_MAP is a
 * code and a file name with a tab between them. Without both there are none.
 */
export function findSamples(): Sample[] {
  const { PSD_SAMPLES_DIR: folder, PSD_SAMPLES_MAP: map } = process.env;
  if (!folder || !map || !existsSync(map)) return [];
  const names = new Map(
    readFileSync(map, 'utf8')
      .split('\n')
      .map((line) => line.split('\t') as [string, string]),
  );
  return CODES.flatMap((code) => {
    const name = names.get(code);
    const path = name && join(folder, name);
    return path && existsSync(path) ? [{ code, path }] : [];
  });
}

export type MadeLayer = Omit<Layer, 'children' | 'imageData'> & {
  /** The pixels as one color with alpha, or as a function of the place in the layer. */
  paint?: Paint;
  /** The mask, as a function of the place in its own box. */
  maskPaint?: (x: number, y: number) => number;
  children?: MadeLayer[];
};
type Paint = Color | ((x: number, y: number) => Color);
type Color = readonly [r: number, g: number, b: number, a: number];

/** A line of text that starts at a place in the document. Its pixels are only a stand-in. */
export function makeText(
  id: number,
  text: string,
  { x, y, font, size = 20 }: { x: number; y: number; font: string; size?: number },
  more: MadeLayer = {},
): MadeLayer {
  return {
    ...{ id, name: text, left: x, top: y - size, right: x + size * 4, bottom: y },
    paint: [255, 0, 0, 255],
    text: {
      ...{ text, transform: [1, 0, 0, 1, x, y] },
      style: { font: { name: font }, fontSize: size, fillColor: { r: 255, g: 0, b: 0 } },
    },
    ...more,
  };
}

function paintArea(width: number, height: number, paint: Paint): PixelData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      data.set(typeof paint === 'function' ? paint(x, y) : paint, (y * width + x) * 4);
  return { width, height, data };
}

function makeLayer({ paint, maskPaint, children, mask, ...layer }: MadeLayer): Layer {
  const size = ({ left = 0, top = 0, right = 0, bottom = 0 }: Partial<Layer>) =>
    [right - left, bottom - top] as const;
  const maskPixels =
    mask && maskPaint
      ? paintArea(...size(mask), (x, y) => {
          const value = maskPaint(x, y);
          return [value, value, value, 255];
        })
      : undefined;
  return {
    ...layer,
    ...(mask && { mask: { ...mask, imageData: maskPixels } }),
    ...(paint && { imageData: paintArea(...size(layer), paint) }),
    ...(children && { children: children.map(makeLayer) }),
  };
}

/** What Photoshop writes about the states of a document, the last one being its own. */
const historyOf = (states: string[]) => `<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:Description xmpMM:InstanceID="xmp.iid:${states.at(-1)}"><xmpMM:History><rdf:Seq>
${states.map((state) => `<rdf:li stEvt:action="saved" stEvt:instanceID="xmp.iid:${state}"/>`).join('\n')}
</rdf:Seq></xmpMM:History></rdf:Description></x:xmpmeta>`;

/** Writes a small document, so that tests do not depend on files nobody else has. */
export function makePsd(
  width: number,
  height: number,
  layers: MadeLayer[],
  options: {
    composite?: Paint;
    isLarge?: boolean;
    states?: string[];
    resources?: ImageResources;
    linkedFiles?: LinkedFile[];
  } = {},
): Uint8Array {
  const { composite, isLarge = false, states, resources, linkedFiles } = options;
  return writePsdUint8Array(
    {
      width,
      height,
      children: layers.map(makeLayer),
      ...(linkedFiles && { linkedFiles }),
      imageData: composite && paintArea(width, height, composite),
      imageResources: {
        ...resources,
        ...(states && { xmpMetadata: historyOf(states) }),
        versionInfo: {
          hasRealMergedData: composite !== undefined,
          writerName: 'test',
          readerName: 'test',
          fileVersion: 1,
        },
      },
    },
    { psb: isLarge },
  );
}

/** A file that only consists of a header, for documents nobody could store. */
export function makeHeader(width: number, height: number, mode = 3, bits = 8): Uint8Array {
  const bytes = new Uint8Array(64);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x38425053);
  view.setUint16(4, 1);
  view.setUint16(12, 3);
  view.setUint32(14, height);
  view.setUint32(18, width);
  view.setUint16(22, bits);
  view.setUint16(24, mode);
  return bytes;
}

/** A file as other programs write it: one stored picture, no layers and no resources. */
export function makeFlatPsd(width: number, height: number, [r, g, b]: Color): Uint8Array {
  const area = width * height;
  const bytes = new Uint8Array(26 + 12 + 2 + area * 3);
  bytes.set(makeHeader(width, height).subarray(0, 26));
  [r, g, b].forEach((value, channel) =>
    bytes.fill(value, 40 + area * channel, 40 + area * (channel + 1)),
  );
  return bytes;
}
