import { createHash } from 'node:crypto';
import { eachOf, StorageError, type Content, type ListedObject, type ObjectStorage } from './types.js';

/** Everything that lasts. Uploads and other files in progress stay where they are. */
const FOLDERS = ['blobs/', 'effects/', 'snapshots/', 'derived/psd/', 'derived/thumbnails/'];
/** These never change under their key. The others may be made again. */
const IS_FINAL = /^(blobs|effects|snapshots)\/|^derived\/psd\/[^/]+\/pictures\//;
/** Whoever finds one takes everything next to it for complete. */
const IS_MANIFEST = /\/manifest-\d+\.json$/;
const BLOB = /^(?:blobs|effects)\/([0-9a-f]{64})$/;
const AT_ONCE = 8;

async function* hashing(content: Content, whenDone: (digest: string) => void) {
  const hash = createHash('sha256');
  for await (const chunk of content instanceof Uint8Array ? [content] : content) {
    hash.update(chunk);
    yield chunk;
  }
  whenDone(hash.digest('hex'));
}

/** Stores an object and reads all of it again. What is not the same does not stay. */
export async function writeAndCheck(
  to: ObjectStorage,
  key: string,
  content: Content,
): Promise<number> {
  let sent = '';
  let kept = '';
  let size = 0;
  await to.write(
    key,
    hashing(content, (digest) => (sent = digest)),
  );
  const { stream } = (await to.read(key)) ?? {};
  if (stream)
    for await (const chunk of hashing(stream, (digest) => (kept = digest))) size += chunk.length;
  if (sent === kept) return size;
  await to.remove(key);
  throw new StorageError('The storage did not keep a file as it was sent');
}

export type CopyResult = 'copied' | 'gone' | 'damaged';

/** Copies one object, unless its content is not what its name says. */
export async function copyObject(
  from: ObjectStorage,
  key: string,
  to: ObjectStorage,
  name = key,
): Promise<CopyResult> {
  const object = await from.read(key);
  if (!object) return 'gone';
  const [, expected] = BLOB.exec(key) ?? [];
  let isDamaged = false;
  const checked = hashing(object.stream, (digest) => {
    isDamaged = expected !== undefined && digest !== expected;
    if (isDamaged) throw new Error('damaged');
  });
  try {
    await writeAndCheck(to, name, checked);
  } catch (error) {
    if (!isDamaged) throw error;
    return 'damaged';
  }
  return 'copied';
}

export type Migration = {
  /** What was copied, or would be in a dry run. */
  copied: number;
  bytes: number;
  skipped: number;
  damaged: string[];
};
export type MigrationOptions = {
  from: ObjectStorage;
  to: ObjectStorage;
  isDryRun?: boolean;
  onProgress?: (done: Migration, total: { objects: number; bytes: number }) => void;
};

/**
 * Copies what the target does not have yet. It can be stopped and started again at any time, also
 * while the app is running, and it never removes anything from the source.
 */
export async function migrate(options: MigrationOptions): Promise<Migration> {
  const { from, to, isDryRun = false, onProgress } = options;
  const known = new Map<string, ListedObject>();
  const missing: ListedObject[] = [];
  const result: Migration = { copied: 0, bytes: 0, skipped: 0, damaged: [] };
  for (const folder of FOLDERS) {
    for await (const object of to.list(folder)) known.set(object.key, object);
    for await (const object of from.list(folder)) {
      const same = known.get(object.key);
      const isCurrent =
        same?.size === object.size &&
        (IS_FINAL.test(object.key) || same.modifiedAt >= object.modifiedAt);
      if (isCurrent) result.skipped += 1;
      else missing.push(object);
    }
  }
  const total = {
    objects: missing.length,
    bytes: missing.reduce((sum, { size }) => sum + size, 0),
  };
  if (isDryRun) return { ...result, copied: total.objects, bytes: total.bytes };
  const copy = async ({ key, size }: ListedObject) => {
    const outcome = await copyObject(from, key, to);
    if (outcome === 'damaged') result.damaged.push(key);
    if (outcome === 'copied') {
      result.copied += 1;
      result.bytes += size;
    }
    onProgress?.(result, total);
  };
  const isLast = ({ key }: ListedObject) => IS_MANIFEST.test(key);
  await eachOf(
    missing.filter((object) => !isLast(object)),
    AT_ONCE,
    copy,
  );
  await eachOf(missing.filter(isLast), AT_ONCE, copy);
  return result;
}
