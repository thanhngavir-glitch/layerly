import {
  threadsApi,
  type CommentRecord,
  type CommentText,
  type PersonRef,
  type Thread,
} from '../../app/comments-api.js';
import { api, send } from '../../app/api.js';
import type { PsdStatus } from '../psd-library/library.js';
import type { Version } from '../psd-sync/sync-api.js';

/** A place in the picture, as a share of its width and height. */
export type PicturePlace = { x: number; y: number };
export type PsdThread = Thread & {
  versionId: string;
  /** Both are empty when it is about the whole picture. */
  x: number | null;
  y: number | null;
  comments: CommentRecord[];
};

/** A version that threads can be about. */
export type DiscussedVersion = {
  id: string;
  number: number;
  /** It never was the current one. */
  isConflict: boolean;
  /** Of its picture, when it is known and comments have a place in it. */
  size: { width: number; height: number } | null;
};
type Discussion = { threads: PsdThread[]; people: PersonRef[]; versions: DiscussedVersion[] };

export function reviewsApi(psdId: string) {
  const base = `/api/psds/${psdId}/comments`;
  return {
    ...threadsApi<PsdThread>(base),
    load: () => api<Discussion>(base),
    start: (versionId: string, place: PicturePlace | undefined, text: CommentText) =>
      send<PsdThread>('POST', `/api/psds/${psdId}/versions/${versionId}/comments`, {
        ...place,
        ...text,
      }),
    resolve: (threadId: string, resolved: boolean) =>
      send<PsdThread>('PATCH', `${base}/${threadId}`, { resolved }),
  };
}

/** A version that somebody saved, with the file it belongs to. */
export type SavedVersion = Version & {
  psd: { id: string; projectId: string; name: string; status: PsdStatus };
  folder: string;
};
export type Feed = { versions: SavedVersion[]; hasMore: boolean; seenAt: string | null };

export const loadFeed = (limit: number, onlyOpen: boolean) =>
  api<Feed>(`/api/psds/reviews?limit=${limit}${onlyOpen ? '&open=1' : ''}`);
/** A file with old versions that nobody has decided about. */
export type WaitingFile = {
  psd: { id: string; projectId: string; name: string; hash: string; status: PsdStatus };
  folder: string;
  versions: number;
  bytes: number;
};
export const loadWaiting = () => api<WaitingFile[]>('/api/psds/reviews/waiting');
export const markFeedSeen = (until: string) => send('POST', '/api/psds/reviews/seen', { until });
