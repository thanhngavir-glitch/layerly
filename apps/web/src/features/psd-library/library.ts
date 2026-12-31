import { MANIFEST_VERSION, TEXTS_VERSION } from '@design-studio/psd-io';
import { api, send } from '../../app/api.js';

export type Role = 'viewer' | 'editor';
export type PsdFolder = {
  id: string;
  name: string;
  /** The folder it is in, or nothing at the top. */
  parentId: string | null;
  createdAt: string;
  role: Role;
};
/** Counts and pictures are of everything in it, at every depth. */
export type PsdFolderSummary = PsdFolder & {
  count: number;
  folderCount: number;
  /** The newest files that have a picture. */
  covers: { id: string; hash: string }[];
};
export type Person = { id: string; name: string };
export type PsdStatus = 'queued' | 'processing' | 'ready' | 'failed';
export type PsdFile = {
  id: string;
  projectId: string;
  name: string;
  /** Changes when the file is replaced. */
  hash: string;
  size: number;
  /** The number of the version everybody sees. */
  version: number;
  status: PsdStatus;
  /** Why it could not be processed. */
  error: string | null;
  width: number | null;
  height: number | null;
  layerCount: number | null;
  groupCount: number | null;
  createdAt: string;
  /** Who added this version. */
  uploader: Person | null;
  /** Who works on it in Photoshop, the first one first. */
  editors: Person[];
  /** Threads about any of its versions that are not resolved. */
  openComments: number;
  /** Animated effects that lie on it. */
  effectCount: number;
  /** Somebody has an older version for a task, and nobody told them about this one. */
  isChangedForTask: boolean;
  role: Role;
};
export type FolderContent = {
  project: PsdFolder;
  /** The folders it is in, the outermost first. */
  path: { id: string; name: string }[];
  folders: PsdFolderSummary[];
  /** The IDs of all folders in it, at every depth. */
  below: string[];
  maxBytes: number;
  psds: PsdFile[];
};
export type OnConflict = 'replace' | 'keep-both';

export const PSD_ENDINGS = '.psd,.psb';
export const LIBRARY_PATH = '/psd';
export const folderPath = (id: string) => `/psd/folder/${id}`;
/** A file, with one of its comments open if there is one given. */
export const viewerPath = (id: string, threadId?: string) =>
  `/psd/${id}${threadId ? `?thread=${threadId}` : ''}`;
/** A file with the list of its comments. */
export const commentsPath = (id: string) => `/psd/${id}?comments`;
/** What was saved lately, for those who look through it. */
export const REVIEWS_PATH = '/psd/reviews';
/** A version of a file with its comments. The current one opens as the file itself. */
export const reviewPath = (id: string, versionId?: string, threadId?: string) =>
  `/psd/${id}/versions${versionId ? `/${versionId}` : ''}${threadId ? `?thread=${threadId}` : ''}`;

const encoded = encodeURIComponent;
/** Folders at every depth. */
export const listFolders = () => api<PsdFolderSummary[]>('/api/projects');
/** Files in every folder. */
export const listFiles = () => api<PsdFile[]>('/api/psds');
export const createFolder = (name: string, parentId?: string) =>
  send<PsdFolder>('POST', parentId ? `/api/projects/${parentId}/folders` : '/api/projects', {
    name,
  });
export const renameFolder = (id: string, name: string) =>
  send<PsdFolder>('PATCH', `/api/projects/${id}`, { name });
export const deleteFolder = (id: string) => send('DELETE', `/api/projects/${id}`);
export const restoreFolder = (id: string) => send('POST', `/api/projects/${id}/restore`);
export const openFolder = (id: string) => api<FolderContent>(`/api/projects/${encoded(id)}/psds`);

type Named = { id: string; name: string };
/** Without an answer for names that are in use there, nothing is moved then. */
export const moveFiles = (
  ids: readonly string[],
  folderId: string,
  onConflict?: 'keep-both' | 'skip',
) =>
  send<{ moved: Named[]; skipped: Named[] }>('POST', `/api/projects/${folderId}/moved`, {
    ids,
    onConflict,
  });

export const openFile = (id: string) => api<PsdFile>(`/api/psds/${encoded(id)}`);
export const deleteFile = (id: string) => send('DELETE', `/api/psds/${id}`);
export const restoreFile = (id: string) => send('POST', `/api/psds/${id}/restore`);
export const retryFile = (id: string) => send('POST', `/api/psds/${id}/retry`);
export const addFile = (
  folderId: string,
  file: { name: string; hash: string; onConflict?: OnConflict },
) => send<PsdFile>('POST', `/api/projects/${folderId}/psds`, file);

/** The hash in the address lets the browser keep the answer for good. */
export function fileUrl(
  { id, hash }: Pick<PsdFile, 'id' | 'hash'>,
  part: 'original' | 'manifest' | 'texts' | 'preview' | 'thumbnail',
): string {
  // Browsers keep what is behind an address for good, and an upgrade may change the manifest.
  const upgrades: Record<string, number> = { manifest: MANIFEST_VERSION, texts: TEXTS_VERSION };
  const version = part in upgrades ? `${hash}-${upgrades[part]}` : hash;
  return `/api/psds/${id}/${part}?v=${version}`;
}

/** Saves what is behind an address of this server, under the name the server gives it. */
export function download(url: string, name = ''): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : Number(value.toFixed(1))} ${units[unit]}`;
}

export function counted(count: number, word: string): string {
  return `${count.toLocaleString('en')} ${word}${count === 1 ? '' : 's'}`;
}
