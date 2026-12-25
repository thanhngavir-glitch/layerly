import { api, send } from './api.js';

export type PersonRef = { id: string; name: string };
export type CommentRecord = {
  id: string;
  author: PersonRef;
  body: string;
  mentions: PersonRef[];
  createdAt: string;
  editedAt: string | null;
};
/** Where a thread is pinned. With a node, `nodeX` and `nodeY` are in the node's own coordinates. */
export type CommentPlace = {
  pageId: string;
  x: number;
  y: number;
  nodeId: string | null;
  nodeX: number | null;
  nodeY: number | null;
};
/** What all threads have, wherever they are pinned. */
export type Thread = {
  id: string;
  resolved: boolean;
  createdAt: string;
  comments: CommentRecord[];
};
export type CommentThread = CommentPlace &
  Thread & {
    /** Grows with every change, so a late answer never replaces a newer one. */
    revision: number;
  };
export type CommentText = { body: string; mentions: string[] };
export type NotificationRecord = {
  id: string;
  kind: 'mention' | 'reply';
  fileId: string;
  fileName: string;
  threadId: string;
  actor: PersonRef;
  text: string;
  createdAt: string;
  read: boolean;
  /** The thread is, so nobody has to look at it any more. */
  resolved: boolean;
};

/** What people do with threads that are there, for all kinds of them. */
export function threadsApi<T extends Thread>(base: string) {
  const one = (threadId: string, commentId: string) => `${base}/${threadId}/replies/${commentId}`;
  return {
    load: () => api<{ threads: T[]; people: PersonRef[] }>(base),
    remove: (threadId: string) => send('DELETE', `${base}/${threadId}`),
    reply: (threadId: string, text: CommentText) =>
      send<T>('POST', `${base}/${threadId}/replies`, text),
    edit: (threadId: string, commentId: string, text: CommentText) =>
      send<T>('PATCH', one(threadId, commentId), text),
    removeOne: (threadId: string, commentId: string) => send('DELETE', one(threadId, commentId)),
  };
}

export function commentsApi(fileId: string) {
  const base = `/api/files/${fileId}/comments`;
  return {
    ...threadsApi<CommentThread>(base),
    start: (place: CommentPlace, text: CommentText) =>
      send<CommentThread>('POST', base, { ...place, ...text }),
    change: (threadId: string, change: { resolved?: boolean; place?: CommentPlace }) =>
      send<CommentThread>('PATCH', `${base}/${threadId}`, change),
  };
}
