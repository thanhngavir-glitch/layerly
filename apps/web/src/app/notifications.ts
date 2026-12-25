import { Signal } from '@design-studio/editor-engine';
import { api, send } from './api.js';
import type { NotificationRecord, PersonRef } from './comments-api.js';

/** What happened in the threads of the signed-in person, the newest first. */
export const notifications = new Signal<readonly NotificationRecord[]>([]);

export async function loadNotifications(): Promise<readonly NotificationRecord[]> {
  notifications.publish(await api<NotificationRecord[]>('/api/notifications'));
  return notifications.value;
}

/** Marks what happened in one thread as read, or everything. */
export async function markRead(threadId?: string): Promise<void> {
  const isMeant = (item: NotificationRecord) => !item.read && (!threadId || item.threadId === threadId);
  if (!notifications.value.some(isMeant)) return;
  notifications.publish(
    notifications.value.map((item) => (isMeant(item) ? { ...item, read: true } : item)),
  );
  await send('POST', '/api/notifications/read', { threadId });
}

/** News about Photoshop files that somebody follows or has changed. */
export type PsdNotice = {
  kind: 'version' | 'conflict';
  psd: { id: string; projectId: string; name: string };
  version: { id: string; number: number };
  actor: PersonRef | null;
  createdAt: string;
  read: boolean;
};
export const psdNotices = new Signal<readonly PsdNotice[]>([]);

export async function loadPsdNotices(): Promise<void> {
  psdNotices.publish(await api<PsdNotice[]>('/api/psds/notices'));
}

export async function markPsdNoticesRead(): Promise<void> {
  if (psdNotices.value.every(({ read }) => read)) return;
  psdNotices.publish(psdNotices.value.map((notice) => ({ ...notice, read: true })));
  await send('POST', '/api/psds/notices/read');
}

/** What somebody wrote about a version of a Photoshop file. */
export type PsdCommentNotice = {
  id: string;
  kind: 'comment' | 'mention' | 'reply';
  threadId: string;
  psd: { id: string; projectId: string; name: string };
  version: { id: string; number: number };
  actor: PersonRef;
  text: string;
  createdAt: string;
  read: boolean;
  /** The thread is, so nobody has to look at it any more. */
  resolved: boolean;
};
export const psdCommentNotices = new Signal<readonly PsdCommentNotice[]>([]);

export async function loadPsdCommentNotices(): Promise<void> {
  psdCommentNotices.publish(await api<PsdCommentNotice[]>('/api/psds/comments/notices'));
}

/** Marks what happened in one thread as read, or everything. */
export async function markPsdCommentsRead(threadId?: string): Promise<void> {
  const isMeant = (item: PsdCommentNotice) =>
    !item.read && (!threadId || item.threadId === threadId);
  if (!psdCommentNotices.value.some(isMeant)) return;
  psdCommentNotices.publish(
    psdCommentNotices.value.map((item) => (isMeant(item) ? { ...item, read: true } : item)),
  );
  await send('POST', '/api/psds/comments/notices/read', { threadId });
}

export function describePsdComment({ kind, actor, psd, version }: PsdCommentNotice): string {
  const what = { comment: 'commented', mention: 'mentioned you', reply: 'replied' }[kind];
  return `${actor.name} ${what} on version ${version.number} of ${psd.name}`;
}

export function describePsdNotice({ kind, psd, actor }: PsdNotice): string {
  const who = actor?.name ?? 'Somebody';
  return kind === 'conflict'
    ? `Two versions of ${psd.name}: ${who} saved from an older one`
    : `${who} saved a new version of ${psd.name}`;
}

export function describeNotification({ actor, kind, fileName }: NotificationRecord): string {
  return kind === 'mention'
    ? `${actor.name} mentioned you in ${fileName}`
    : `${actor.name} replied in ${fileName}`;
}
