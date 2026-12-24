import type { ExportPicture } from '@design-studio/io';
import { blobUrl } from '../../app/blobs.js';

/** Files only take these two kinds, upright and without anything that PDF cannot store. */
export async function readPicture(hash: string): Promise<ExportPicture | undefined> {
  const response = await fetch(blobUrl(hash));
  if (!response.ok) return undefined;
  const blob = await response.blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const picture = await createImageBitmap(blob);
  const { width, height } = picture;
  try {
    if (isPlainPng(bytes)) return { bytes, type: 'image/png', width, height };
    if (isJpeg(bytes) && jpegOrientation(bytes) === 1)
      return { bytes, type: 'image/jpeg', width, height };
    const type = isJpeg(bytes) ? 'image/jpeg' : 'image/png';
    return { bytes: await redraw(picture, type), type, width, height };
  } finally {
    picture.close();
  }
}

/** The drawing library only writes PNG files. */
export async function toJpeg(png: Uint8Array): Promise<Uint8Array> {
  const picture = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
  try {
    return await redraw(picture, 'image/jpeg');
  } finally {
    picture.close();
  }
}

async function redraw(picture: ImageBitmap, type: ExportPicture['type']): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.95));
  if (!blob) throw new RangeError('A picture is too large to be exported.');
  return new Uint8Array(await blob.arrayBuffer());
}

const isJpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8;

/** Eight bits for each channel, and not interlaced. */
export function isPlainPng(bytes: Uint8Array): boolean {
  const isPng = [0x89, 0x50, 0x4e, 0x47].every((byte, index) => bytes[index] === byte);
  return isPng && bytes[24] === 8 && bytes[28] === 0;
}

/** How a camera was held, from 1 to 8. Browsers turn the picture, other programs may not. */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 4 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!;
    if (marker === 0xda) return 1;
    const length = view.getUint16(at + 2);
    const start = at + 4;
    const isExif = marker === 0xe1 && length > 16 && view.getUint32(start) === 0x45786966;
    if (isExif) return exifOrientation(view, start + 6, at + 2 + length);
    at += 2 + length;
  }
  return 1;
}

function exifOrientation(view: DataView, start: number, end: number): number {
  const limit = Math.min(end, view.byteLength);
  const little = view.getUint16(start) === 0x4949;
  const entries = start + view.getUint32(start + 4, little);
  if (entries + 2 > limit) return 1;
  const count = view.getUint16(entries, little);
  for (let index = 0; index < count; index += 1) {
    const entry = entries + 2 + index * 12;
    if (entry + 12 > limit) return 1;
    if (view.getUint16(entry, little) !== 0x0112) continue;
    const value = view.getUint16(entry + 8, little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}
