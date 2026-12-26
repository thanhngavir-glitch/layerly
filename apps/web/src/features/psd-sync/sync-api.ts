import { api, ApiError, send } from '../../app/api.js';
import { uploadBlob } from '../../app/blobs.js';
import { addFile, type Person, type PsdFile } from '../psd-library/library.js';
import type { LibraryState, LinkedBefore, Match, SavedVersion, SyncServer } from './link.js';

export type Version = {
  id: string;
  number: number;
  hash: string;
  size: number;
  source: 'upload' | 'computer' | 'restore' | 'design';
  restoredFrom: number | null;
  /** It was not made from the version that was the newest one then. */
  isConflict: boolean;
  isCurrent: boolean;
  createdAt: string;
  author: Person | null;
  /** How many threads about it are not resolved, and how many are. */
  openComments: number;
  resolvedComments: number;
  /** Somebody chose it, so the versions that were there before are deleted after some days. */
  isPicked: boolean;
  pickedAt: string | null;
  pickedBy: Person | null;
  /** When this version is deleted, because another one was picked. */
  expiresAt: string | null;
};
/** What picking a version would do right now. */
export type PickPlan = {
  /** The newest version it knows about. */
  newestId: string;
  /** The version is not the current one, so it comes back as a new one first. */
  isRestored: boolean;
  /** All other versions, which are deleted. */
  count: number;
  expiresAt: string;
  freedBytes: number;
  openComments: number;
  /** Newer work that is among them. */
  newer: { number: number; author: Person | null }[];
};

const versionPath = (psdId: string, versionId: string) =>
  `/api/psds/${psdId}/versions/${versionId}`;
export const versionUrl = (
  psdId: string,
  { id, hash }: Pick<Version, 'id' | 'hash'>,
  part: 'original' | 'preview' | 'thumbnail',
) => `${versionPath(psdId, id)}/${part}?v=${hash}`;

export const listVersions = (psdId: string) => api<Version[]>(`/api/psds/${psdId}/versions`);
export const restoreVersion = (psdId: string, versionId: string, base: string) =>
  send<PsdFile>('POST', `${versionPath(psdId, versionId)}/restore`, { base });
export const planPick = (psdId: string, versionId: string) =>
  api<PickPlan>(`${versionPath(psdId, versionId)}/pick`);
export const pickVersion = (psdId: string, versionId: string, newestId: string) =>
  send<{ version: Version }>('POST', `${versionPath(psdId, versionId)}/pick`, { newestId });
export const undoPick = (psdId: string) => send('DELETE', `/api/psds/${psdId}/pick`);
export const startEditing = (psdId: string) => send<PsdFile>('POST', `/api/psds/${psdId}/editing`);
export const stopEditing = (psdId: string) => send<PsdFile>('DELETE', `/api/psds/${psdId}/editing`);
export const linkedBefore = () => api<LinkedBefore[]>('/api/psds/links');

export const syncServer: SyncServer = {
  follow: async (links) =>
    links.length > 0 ? send<LibraryState[]>('POST', '/api/psds/links', { links }) : [],
  unfollow: async (id) => void (await send('DELETE', `/api/psds/links/${id}`)),
  fetchVersion: async (psdId, versionId) => {
    const lost = () => new ApiError(0, 'network', 'The connection was lost.');
    const response = await fetch(`${versionPath(psdId, versionId)}/original`).catch(() => {
      throw lost();
    });
    if (!response.ok)
      throw new ApiError(response.status, 'unknown', 'The new version could not be loaded.');
    return response.blob().catch(() => {
      throw lost();
    });
  },
  store: (content, onProgress) => uploadBlob(content, { onProgress }),
  save: (psdId, file) => send<SavedVersion>('POST', `/api/psds/${psdId}/versions`, file),
  restore: restoreVersion,
  match: (files) => send<Match[][]>('POST', '/api/psds/match', { files }),
  add: addFile,
};
