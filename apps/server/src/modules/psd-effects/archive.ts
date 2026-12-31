import type { PackedFile } from '@design-studio/effects';
import { Zip, ZipPassThrough } from 'fflate';
import type { ObjectStorage } from '../../storage/index.js';

/** What the format can hold without its extension for large archives. */
const MOST_BYTES = 0xffffffff - 64 * 1024 * 1024;
const MOST_FILES = 0xffff - 1;

export const fitsInArchive = (files: readonly PackedFile[]): boolean =>
  files.length <= MOST_FILES && files.reduce((sum, { size }) => sum + size, 0) <= MOST_BYTES;

/**
 * An archive that is made while it is sent, so that no file is ever in memory as a whole. The
 * files are only stored in it, because pictures are compressed already.
 */
export async function* archiveOf(
  storage: Pick<ObjectStorage, 'read'>,
  keyOf: (hash: string) => string,
  files: readonly PackedFile[],
  placement: { path: string; text: string },
): AsyncGenerator<Uint8Array> {
  let ready: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else ready.push(chunk);
  });
  const take = () => {
    if (failure) throw failure;
    const chunks = ready;
    ready = [];
    return chunks;
  };
  const begin = (path: string) => {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    return entry;
  };
  for (const { path, hash } of files) {
    const object = await storage.read(keyOf(hash));
    if (!object) throw new Error('A file of an effect is missing');
    const entry = begin(path);
    for await (const chunk of object.stream) {
      // The archive keeps what it is given until it is sent.
      entry.push(Uint8Array.from(chunk as Uint8Array));
      yield* take();
    }
    entry.push(new Uint8Array(), true);
    yield* take();
  }
  begin(placement.path).push(new TextEncoder().encode(placement.text), true);
  zip.end();
  yield* take();
}
