import { PsdError } from '../limits.js';
import type { Rect } from '../manifest.js';
import type { Pixels } from '../pixels.js';
import { made } from './bytes.js';
import type { LayerRecord, PsdStructure } from './structure.js';

export type PlacedPixels = Pixels & { x: number; y: number };

/** Runs of equal bytes and of different ones, the way Photoshop packs a row. */
export function packRow(row: Uint8Array): Uint8Array {
  const packed = new Uint8Array(row.length + Math.ceil(row.length / 128) + 1);
  let to = 0;
  let at = 0;
  const equalFrom = (from: number) => {
    let end = from + 1;
    while (end < row.length && end - from < 128 && row[end] === row[from]) end += 1;
    return end - from;
  };
  while (at < row.length) {
    const equal = equalFrom(at);
    if (equal >= 3 || (equal === 2 && at + 2 === row.length)) {
      packed[to] = 257 - equal;
      packed[to + 1] = row[at]!;
      to += 2;
      at += equal;
      continue;
    }
    const start = at;
    while (at < row.length && at - start < 128 && equalFrom(at) < 3) at += 1;
    packed[to] = at - start - 1;
    packed.set(row.subarray(start, at), to + 1);
    to += 1 + at - start;
  }
  return packed.slice(0, to);
}

export function unpackRow(packed: Uint8Array, width: number): Uint8Array {
  const row = new Uint8Array(width);
  let to = 0;
  for (let at = 0; at < packed.length; ) {
    const count = packed[at]!;
    at += 1;
    if (count === 128) continue;
    const length = count < 128 ? count + 1 : 257 - count;
    if (to + length > width) throw new PsdError('The stored picture is damaged');
    if (count < 128) row.set(packed.subarray(at, at + length), to);
    else row.fill(packed[at]!, to, to + length);
    at += count < 128 ? length : 1;
    to += length;
  }
  if (to !== width) throw new PsdError('The stored picture is damaged');
  return row;
}

const PACKED = 1;

function packRows(rows: readonly Uint8Array[], isLarge: boolean): Uint8Array {
  return made((writer) => {
    writer.u16(PACKED);
    for (const { length } of rows) {
      if (isLarge) writer.u32(length);
      else writer.u16(length);
    }
    for (const row of rows) writer.put(row);
  });
}

/** Rows of up to 30,000 pixels fit into a PSD, and longer ones only into a PSB. */
function checkSize({ width, height, data }: Pixels, isLarge: boolean): void {
  if (data.length !== width * height * 4) throw new PsdError('The picture has the wrong size');
  if (!isLarge && Math.max(width, height) > 30_000)
    throw new PsdError('The picture is too large for a PSD');
}

/** Gives a layer other pixels. Its masks stay as they are. */
export function setPixels(record: LayerRecord, pixels: PlacedPixels, isLarge: boolean): void {
  checkSize(pixels, isLarge);
  const { x, y, width, height, data } = pixels;
  if (!Number.isInteger(x) || !Number.isInteger(y))
    throw new PsdError('Pixels have to lie on whole pixels of the document');
  const plane = (channel: number) => {
    const rows = Array.from({ length: height }, (_, row) =>
      packRow(
        Uint8Array.from({ length: width }, (_, at) => data[(row * width + at) * 4 + channel]!),
      ),
    );
    return packRows(rows, isLarge);
  };
  record.box = { top: y, left: x, bottom: y + height, right: x + width };
  record.channels = [
    ...[-1, 0, 1, 2].map((id) => ({ id, data: plane(id < 0 ? 3 : id) })),
    ...record.channels.filter(({ id }) => id < -1),
  ];
}

/** Colors that are partly transparent are stored as if they were lying on white. */
const onWhite = (value: number, alpha: number) =>
  Math.round((value * alpha + 255 * (255 - alpha)) / 255);

/**
 * Replaces the pixels of the stored picture for which there are new ones. Rows without any stay
 * the bytes that they were, and so do the other pixels of a row.
 */
export function setMerged(
  file: PsdStructure,
  pixels: Pixels,
  isNew: (at: number) => boolean,
): { changed: number; box?: Rect } {
  const { width, height, channels, isLarge } = file.header;
  if (pixels.width !== width || pixels.height !== height)
    throw new PsdError('The picture has the wrong size');
  checkSize(pixels, isLarge);
  const [top, left, bottom, right] = [height, width, -1, -1];
  const box = { top, left, bottom, right };
  let changed = 0;
  const isTouched = Array.from({ length: height }, (_, y) => {
    let any = false;
    for (let x = 0; x < width; x += 1) {
      if (!isNew(y * width + x)) continue;
      any = true;
      changed += 1;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
    }
    if (any) [box.top, box.bottom] = [Math.min(box.top, y), y];
    return any;
  });
  if (changed === 0) return { changed };

  const { data } = pixels;
  const rows = splitMerged(file).map((row, index) => {
    const y = index % height;
    const channel = Math.floor(index / height);
    const isAlpha = channel === 3 && file.hasAlpha;
    // Further channels are saved selections, which have nothing to do with the layers.
    if (!isTouched[y] || (channel >= 3 && !isAlpha)) return row.packed();
    const values = row.values();
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      if (!isNew(at)) continue;
      const alpha = data[at * 4 + 3]!;
      values[x] = isAlpha ? alpha : onWhite(data[at * 4 + channel]!, alpha);
    }
    return packRow(values);
  });
  if (rows.length !== height * channels) throw new PsdError('The stored picture is damaged');
  file.merged = packRows(rows, isLarge);
  const size = { width: box.right - box.left + 1, height: box.bottom - box.top + 1 };
  return { changed, box: { x: box.left, y: box.top, ...size } };
}

type Row = { packed: () => Uint8Array; values: () => Uint8Array };

function splitMerged({ header, merged }: PsdStructure): Row[] {
  const { width, height, channels, isLarge } = header;
  const count = height * channels;
  const view = new DataView(merged.buffer, merged.byteOffset, merged.byteLength);
  const kind = view.getUint16(0);
  if (kind > PACKED) throw new PsdError('The stored picture is packed in an unknown way');
  const size = isLarge ? 4 : 2;
  let at = kind === PACKED ? 2 + count * size : 2;
  return Array.from({ length: count }, (_, index) => {
    const place = 2 + index * size;
    const length =
      kind === PACKED ? (isLarge ? view.getUint32(place) : view.getUint16(place)) : width;
    const bytes = merged.subarray(at, (at += length));
    if (kind === PACKED) return { packed: () => bytes, values: () => unpackRow(bytes, width) };
    return { packed: () => packRow(bytes), values: () => new Uint8Array(bytes) };
  });
}
