import { Signal } from '@design-studio/editor-engine';
import { api, send } from './api.js';
import type { NotificationRecord } from './comments-api.js';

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

export function describeNotification({ actor, kind, fileName }: NotificationRecord): string {
  return kind === 'mention'
    ? `${actor.name} mentioned you in ${fileName}`
    : `${actor.name} replied in ${fileName}`;
}
