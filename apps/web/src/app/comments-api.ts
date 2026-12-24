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
export type CommentThread = CommentPlace & {
  id: string;
  /** Grows with every change, so a late answer never replaces a newer one. */
  revision: number;
  resolved: boolean;
  createdAt: string;
  comments: CommentRecord[];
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
};

export function commentsApi(fileId: string) {
  const base = `/api/files/${fileId}/comments`;
  const one = (threadId: string, commentId: string) => `${base}/${threadId}/replies/${commentId}`;
  return {
    load: () => api<{ threads: CommentThread[]; people: PersonRef[] }>(base),
    start: (place: CommentPlace, text: CommentText) =>
      send<CommentThread>('POST', base, { ...place, ...text }),
    change: (threadId: string, change: { resolved?: boolean; place?: CommentPlace }) =>
      send<CommentThread>('PATCH', `${base}/${threadId}`, change),
    remove: (threadId: string) => send('DELETE', `${base}/${threadId}`),
    reply: (threadId: string, text: CommentText) =>
      send<CommentThread>('POST', `${base}/${threadId}/replies`, text),
    edit: (threadId: string, commentId: string, text: CommentText) =>
      send<CommentThread>('PATCH', one(threadId, commentId), text),
    removeOne: (threadId: string, commentId: string) => send('DELETE', one(threadId, commentId)),
  };
}
