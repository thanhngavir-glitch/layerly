import type { Database } from '../db/index.js';
import { docSnapshots } from '../db/schema.js';
import { snapshotKey } from '../sync/room-manager.js';
import { copyObject, writeAndCheck } from './transfer.js';
import { eachOf, StorageError, type Content, type ObjectStorage } from './types.js';

const ROOT = 'backups/';
const STAMP = /^\d{8}T\d{6}Z$/;
const DUMP = 'database.dump';
const AT_ONCE = 8;

const folderOf = (stamp: string) => {
  if (!STAMP.test(stamp)) throw new Error('A backup is named like 20260131T235900Z');
  return `${ROOT}${stamp}`;
};

/** The backups with a database in them, the newest one first. */
export async function listBackups(storage: ObjectStorage): Promise<string[]> {
  const stamps: string[] = [];
  for await (const { key } of storage.list(ROOT)) {
    const [stamp = '', name] = key.slice(ROOT.length).split('/');
    if (STAMP.test(stamp) && name === DUMP) stamps.push(stamp);
  }
  return stamps.sort().reverse();
}

/**
 * Copies the snapshots that the database names. The server removes old ones after a day, and then
 * an older database could not find its documents any more. Returns the ones that are missing.
 */
export async function backUpSnapshots(
  storage: ObjectStorage,
  db: Database,
  stamp: string,
): Promise<string[]> {
  const folder = folderOf(stamp);
  const copied = new Set<string>();
  for await (const { key } of storage.list(`${folder}/snapshots/`)) copied.add(key);
  const rows = await db.select({ path: docSnapshots.path }).from(docSnapshots);
  const keys = rows.flatMap(({ path }) => snapshotKey(path) ?? []);
  const missing: string[] = [];
  await eachOf(
    keys.filter((key) => !copied.has(`${folder}/${key}`)),
    AT_ONCE,
    async (key) => {
      if ((await copyObject(storage, key, storage, `${folder}/${key}`)) !== 'copied')
        missing.push(key);
    },
  );
  return missing;
}

/** Stores the database next to its snapshots, and removes all but the newest backups. */
export async function backUpDatabase(
  storage: ObjectStorage,
  stamp: string,
  dump: Content,
  keep: number,
): Promise<number> {
  const size = await writeAndCheck(storage, `${folderOf(stamp)}/${DUMP}`, dump);
  if (size === 0) {
    await storage.remove(`${folderOf(stamp)}/${DUMP}`);
    throw new Error('The database arrived empty, so nothing was saved');
  }
  const [oldest] = (await listBackups(storage)).slice(0, keep).reverse();
  const outdated = new Set<string>();
  for await (const { key } of storage.list(ROOT)) {
    const [name = ''] = key.slice(ROOT.length).split('/');
    // Also the ones that were never finished.
    if (STAMP.test(name) && oldest && name < oldest) outdated.add(name);
  }
  for (const name of outdated) await storage.removeFolder(folderOf(name));
  return size;
}

/** Puts the snapshots of a backup back where they were, and gives out its database. */
export async function openBackup(
  storage: ObjectStorage,
  wanted: string,
): Promise<{ stamp: string; snapshots: number; database: AsyncIterable<Uint8Array> }> {
  const stamp = wanted === 'latest' ? (await listBackups(storage))[0] : wanted;
  if (!stamp) throw new Error('There is no backup in this storage');
  const folder = folderOf(stamp);
  if (!(await storage.head(`${folder}/${DUMP}`))) throw new Error(`There is no backup ${stamp}`);
  const missing: string[] = [];
  for await (const { key, size } of storage.list(`${folder}/snapshots/`)) {
    const original = key.slice(folder.length + 1);
    if ((await storage.head(original))?.size !== size) missing.push(original);
  }
  await eachOf(missing, AT_ONCE, async (key) => {
    await copyObject(storage, `${folder}/${key}`, storage, key);
  });
  const dump = await storage.read(`${folder}/${DUMP}`);
  if (!dump) throw new StorageError('The backup was removed in the meantime');
  return { stamp, snapshots: missing.length, database: dump.stream };
}
