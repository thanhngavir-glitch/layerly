import { api, send, type FileRecord } from '../app/api.js';
import { filePath } from '../app/links.js';
import { fileUrl, viewerPath, type Person, type PsdStatus } from '../features/psd-library/library.js';

type Opened = { openedAt: string; maker: Person | null };
/** A file that somebody opened, as the server lists it. */
export type RecentRecord =
  | (Opened & FileRecord & { kind: 'file' })
  | (Opened & { kind: 'psd'; id: string; name: string; hash: string; status: PsdStatus });

/** A file as the list shows it, whichever kind it is. */
export type Entry = {
  kind: 'file' | 'psd';
  id: string;
  name: string;
  path: string;
  picture?: string;
  /** When it was viewed or modified last, whatever the list is about. */
  time: string;
  maker: Person | null;
  /** Only there for design files of this person, who alone may rename and delete them. */
  own?: FileRecord;
};

export const KIND_NAMES = { file: 'Design file', psd: 'Photoshop file' } as const;

let lastOpened: Promise<unknown> = Promise.resolve();

/**
 * Tells the server that this person opened a file. Nobody has to hear of it when that fails,
 * because the file itself is open.
 */
export function rememberOpened(kind: 'files' | 'psds', id: string): void {
  // It arrives also when the page is closed right away.
  const init = { method: 'POST', keepalive: true };
  lastOpened = api(`/api/${kind}/${id}/opened`, init).catch(() => undefined);
}

/** Waits for a file that was opened a moment ago, so that it is never missing. */
export const listRecents = () => lastOpened.then(() => api<RecentRecord[]>('/api/recents'));

export const forgetOpened = ({ kind, id }: Pick<Entry, 'kind' | 'id'>) =>
  send('DELETE', `/api/recents/${kind === 'psd' ? 'psds' : 'files'}/${id}`);

const pictureOf = ({ id, thumbnailAt }: FileRecord) =>
  thumbnailAt ? `/api/files/${id}/thumbnail?v=${thumbnailAt}` : undefined;

export function ownEntry(file: FileRecord, user: Person): Entry {
  const { id, name, updatedAt: time } = file;
  const maker = { id: user.id, name: user.name };
  return { kind: 'file', id, name, path: filePath(id), picture: pictureOf(file), time, maker, own: file };
}

export function recentEntry(record: RecentRecord, userId: string): Entry {
  const { id, name, openedAt: time, maker } = record;
  if (record.kind === 'file') {
    const own = record.ownerId === userId ? record : undefined;
    return { kind: 'file', id, name, path: filePath(id), picture: pictureOf(record), time, maker, own };
  }
  // Asking for the picture of a file that is not processed yet would only fail.
  const picture = record.status === 'ready' ? fileUrl(record, 'thumbnail') : undefined;
  return { kind: 'psd', id, name, path: viewerPath(id), picture, time, maker };
}

export type Order = 'time' | 'name';

/** What a list shows for these words, in this order. */
export function arrange(entries: readonly Entry[], query: string, order: Order): Entry[] {
  const text = query.trim().toLowerCase();
  return entries
    .filter(({ name }) => name.toLowerCase().includes(text))
    .sort((a, b) =>
      order === 'name' ? a.name.localeCompare(b.name) : b.time.localeCompare(a.time),
    );
}
