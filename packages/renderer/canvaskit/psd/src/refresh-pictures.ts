import type { Pixels, PsdWarning, Rect } from '@design-studio/psd-io';
import { openPsd, type PsdSource, type SourceLayer } from '@design-studio/psd-io/read';
import {
  joined,
  setMerged,
  setThumbnail,
  thumbnailSize,
  writeStructure,
  type PsdStructure,
} from '@design-studio/psd-io/save';
import { drawPixels, toImage } from './canvaskit.js';
import { composeArea } from './compose.js';
import { convertPsd } from './convert.js';

export type Refreshed = {
  /** How many pixels of the stored picture are new, and the box around them. */
  changed: number;
  box?: Rect;
  /** What Photoshop draws differently in the layers that can be seen. */
  warnings: PsdWarning[];
};

/** CanvasKit for Node can only write PNG. The pixels have no transparency. */
export type JpegEncoder = (pixels: Pixels) => Promise<Uint8Array>;

/**
 * Keeps the pixels of layers until they are drawn. The layers of a large file take many times
 * more memory than the file, so the server puts them on the disk.
 */
export type PixelShelf = {
  put: (name: string, data: Pixels['data']) => Promise<void>;
  take: (name: string) => Pixels['data'];
};

function shelfInMemory(): PixelShelf {
  const kept = new Map<string, Pixels['data']>();
  return {
    put: async (name, data) => void kept.set(name, data),
    take: (name) => kept.get(name)!,
  };
}

/**
 * Makes the stored picture and the thumbnail show the layers as they are now. Both states are
 * drawn, and only pixels that differ between them are replaced. So everything that was not
 * changed stays as Photoshop drew it, also where this app draws it a little differently.
 */
export async function refreshPictures(
  ck: any,
  before: PsdStructure,
  after: PsdStructure,
  encodeJpeg: JpegEncoder,
  shelf?: PixelShelf,
): Promise<Refreshed> {
  const old = await drawVisible(ck, before, shelf);
  const { pixels, warnings } = await drawVisible(ck, after, shelf);
  const [was, is] = [viewOf(old.pixels), viewOf(pixels)];
  const result = setMerged(after, pixels, (at) => was[at] !== is[at]);
  const size = thumbnailSize(after);
  if (size && result.changed > 0) setThumbnail(after, await encodeJpeg(shrink(ck, pixels, size)));
  return { ...result, warnings };
}

/** One number for each pixel. */
const viewOf = ({ data }: Pixels) =>
  new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);

/**
 * Draws a file without decoding what cannot be seen in it. CanvasKit never gives memory back, so
 * it gets one picture at a time.
 */
export async function drawVisible(
  ck: any,
  file: PsdStructure,
  shelf = shelfInMemory(),
): Promise<{ pixels: Pixels; warnings: PsdWarning[] }> {
  const source = openPsd(joined(writeStructure(file, { isForDrawing: true })));
  const layers = visibleOf(source.layers);
  const sizes = new Map<string, { width: number; height: number }>();
  let current: { hash: string; image: any } | undefined;
  const { width, height } = source;
  try {
    const { children } = await convertPsd(ck, { ...source, layers } satisfies PsdSource, {
      store: async (pixels) => {
        const hash = String(sizes.size);
        sizes.set(hash, { width: pixels.width, height: pixels.height });
        await shelf.put(hash, pixels.data);
        return { hash, bytes: 0 };
      },
    });
    const area = { x: 0, y: 0, width, height };
    const image = ({ hash }: { hash: string }) => {
      if (current?.hash === hash) return current.image;
      current?.image.delete();
      current = undefined;
      current = { hash, image: toImage(ck, { ...sizes.get(hash)!, data: shelf.take(hash) }) };
      return current.image;
    };
    const drawn = composeArea(ck, children, area, { image, isVisible: () => true });
    const pixels = drawn ?? { width, height, data: new Uint8ClampedArray(width * height * 4) };
    return { pixels, warnings: [...new Set(layers.flatMap(warningsOf))] };
  } finally {
    current?.image.delete();
  }
}

/** Layers that are clipped to a hidden one are hidden with it. */
function visibleOf(layers: readonly SourceLayer[]): SourceLayer[] {
  let isBaseVisible = true;
  return layers.flatMap((layer) => {
    if (!layer.clipped) isBaseVisible = layer.visible;
    if (!layer.visible || !isBaseVisible) return [];
    return [layer.children ? { ...layer, children: visibleOf(layer.children) } : layer];
  });
}

const warningsOf = ({ warnings, children = [] }: SourceLayer): PsdWarning[] => [
  ...warnings,
  ...children.flatMap(warningsOf),
];

/** On white, as the small pictures of Photoshop are. */
function shrink(ck: any, pixels: Pixels, { width, height }: Omit<Rect, 'x' | 'y'>): Pixels {
  const image = toImage(ck, pixels);
  const smooth = image.makeCopyWithDefaultMipmaps();
  try {
    return drawPixels(ck, { x: 0, y: 0, width, height }, (canvas) => {
      canvas.clear(ck.WHITE);
      canvas.scale(width / pixels.width, height / pixels.height);
      canvas.drawImageOptions(smooth, 0, 0, ck.FilterMode.Linear, ck.MipmapMode.Linear, null);
    });
  } finally {
    smooth.delete();
    image.delete();
  }
}
