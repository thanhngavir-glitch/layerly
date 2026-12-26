import { readFile } from 'node:fs/promises';

/** A font file. Collections have several faces in one file. */
export type FontFile = { path: string; face?: number };

const ENTRY = 16;
const HEADER = 12;
const filledUp = (length: number) => (length + 3) & ~3;

/** One face of a collection as a file of its own, because only the first one can be drawn with. */
export function faceOf(collection: Buffer, face: number): Buffer {
  const at = collection.readUInt32BE(HEADER + face * 4);
  const count = collection.readUInt16BE(at + 4);
  const head = Buffer.from(collection.subarray(at, at + HEADER + count * ENTRY));
  const parts: Buffer[] = [head];
  let place = head.length;
  for (let row = HEADER; row < head.length; row += ENTRY) {
    const [start, length] = [head.readUInt32BE(row + 8), head.readUInt32BE(row + 12)];
    head.writeUInt32BE(place, row + 8);
    const table = Buffer.alloc(filledUp(length));
    collection.copy(table, 0, start, start + length);
    parts.push(table);
    place += table.length;
  }
  return Buffer.concat(parts);
}

export async function readFont({ path, face }: FontFile): Promise<ArrayBuffer> {
  const file = await readFile(path);
  const font = face === undefined ? file : faceOf(file, face);
  return new Uint8Array(font).buffer;
}
