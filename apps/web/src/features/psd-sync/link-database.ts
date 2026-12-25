import type { FolderLink, Link, LinkStore } from './link.js';
import type { LocalFolder } from './local-files.js';

const WORK_FOLDER = 'work-folder';

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * The links of one person in this browser. The database is the only place that can keep access to
 * files, and it belongs to the address the app is open at.
 */
export function openLinkDatabase(userId: string): LinkStore {
  let opened: Promise<IDBDatabase> | undefined;
  const open = () => {
    const request = indexedDB.open(`design-studio-psd-links-${userId}`, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('links', { keyPath: 'id' });
      request.result.createObjectStore('folders', { keyPath: 'id' });
      request.result.createObjectStore('settings');
    };
    return done(request);
  };
  type Table = 'links' | 'folders' | 'settings';
  const run = async <T>(
    table: Table,
    mode: IDBTransactionMode,
    work: (table: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    opened ??= open();
    const transaction = (await opened).transaction(table, mode);
    const result = await done(work(transaction.objectStore(table)));
    if (mode === 'readwrite')
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
    return result;
  };
  const read = <T>(table: Table, work: (table: IDBObjectStore) => IDBRequest<T>) =>
    run(table, 'readonly', work);
  const write = async <T>(table: Table, work: (table: IDBObjectStore) => IDBRequest<T>) =>
    void (await run(table, 'readwrite', work));
  return {
    links: () => read('links', (table) => table.getAll() as IDBRequest<Link[]>),
    link: (id) => read('links', (table) => table.get(id) as IDBRequest<Link | undefined>),
    putLink: (link) => write('links', (table) => table.put(link)),
    removeLink: (id) => write('links', (table) => table.delete(id)),
    folders: () => read('folders', (table) => table.getAll() as IDBRequest<FolderLink[]>),
    putFolder: (folder) => write('folders', (table) => table.put(folder)),
    removeFolder: (id) => write('folders', (table) => table.delete(id)),
    workFolder: () =>
      read('settings', (table) => table.get(WORK_FOLDER) as IDBRequest<LocalFolder | undefined>),
    putWorkFolder: (folder) => write('settings', (table) => table.put(folder, WORK_FOLDER)),
  };
}
