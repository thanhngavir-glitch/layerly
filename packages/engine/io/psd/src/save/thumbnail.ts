import { Reader } from '../byte-reader.js';
import { made } from './bytes.js';
import { RESOURCE, type PsdStructure } from './structure.js';

const JPEG = 1;

/** The size of the small picture for file browsers, or nothing when the file has none. */
export function thumbnailSize(file: PsdStructure): { width: number; height: number } | undefined {
  const content = file.resources.find(({ id }) => id === RESOURCE.thumbnail)?.content;
  if (!content || content.length < 28) return undefined;
  const reader = new Reader(content);
  if (reader.u32() !== JPEG) return undefined;
  return { width: reader.u32(), height: reader.u32() };
}

/** Replaces the small picture by a JPEG of the same size. */
export function setThumbnail(file: PsdStructure, jpeg: Uint8Array): void {
  const size = thumbnailSize(file);
  if (!size) return;
  const { width, height } = size;
  const rowBytes = Math.floor((width * 24 + 31) / 32) * 4;
  const content = made((writer) => {
    for (const value of [JPEG, width, height, rowBytes, rowBytes * height, jpeg.length])
      writer.u32(value);
    writer.u16(24);
    writer.u16(1);
    writer.put(jpeg);
  });
  file.resources = file.resources.map((resource) =>
    resource.id === RESOURCE.thumbnail ? { ...resource, content } : resource,
  );
}
