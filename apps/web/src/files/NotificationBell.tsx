import { useEffect } from 'react';
import { filePath } from '../app/links.js';
import {
  describeNotification,
  describePsdNotice,
  loadNotifications,
  loadPsdNotices,
  markPsdNoticesRead,
  markRead,
  notifications,
  psdNotices,
} from '../app/notifications.js';
import { navigate } from '../app/router.js';
import { watchLibrary } from '../features/psd-library/live-updates.js';
import { openSyncDialog } from '../features/psd-sync/dialogs-state.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import { timeAgo } from './relative-time.js';

const REFRESH_MS = 30_000;
const MAX_SHOWN = 12;

/**
 * Mentions, replies and new versions of Photoshop files. The server tells when files change. It
 * does not for comments, so the page asks for them now and then.
 */
export function NotificationBell() {
  const comments = useSignal(notifications);
  const notices = useSignal(psdNotices);
  useEffect(() => {
    const loadNotices = () => void loadPsdNotices().catch(() => undefined);
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      void loadNotifications().catch(() => undefined);
      loadNotices();
    };
    load();
    const unwatch = watchLibrary(loadNotices);
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener('focus', load);
    return () => {
      unwatch();
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, []);

  const items = [
    ...comments.map((item) => ({
      label: describeNotification(item),
      icon: item.kind === 'mention' ? ('at-sign' as const) : ('message-circle' as const),
      createdAt: item.createdAt,
      read: item.read,
      run: () => navigate(filePath(item.fileId, item.threadId)),
    })),
    ...notices.map((notice) => ({
      label: describePsdNotice(notice),
      icon: notice.kind === 'conflict' ? ('triangle-alert' as const) : ('layers' as const),
      createdAt: notice.createdAt,
      read: notice.read,
      run: () => {
        void markPsdNoticesRead().catch(() => undefined);
        openSyncDialog({ kind: 'versions', psdId: notice.psd.id });
      },
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const unread = items.filter(({ read }) => !read).length;
  const menu = (): MenuItem[] => [
    { heading: 'Notifications' },
    ...items.slice(0, MAX_SHOWN).map(
      (item): MenuItem => ({
        label: `${item.label} · ${timeAgo(item.createdAt)}`,
        icon: item.icon,
        run: item.run,
      }),
    ),
    ...(items.length === 0 ? [{ label: 'Nothing new', disabled: true }] : []),
    'separator',
    {
      label: 'Mark all as read',
      disabled: unread === 0,
      run: () => {
        void markRead().catch(() => undefined);
        void markPsdNoticesRead().catch(() => undefined);
      },
    },
  ];
  return (
    <button
      className={`icon-btn icon-btn--lg bell${unread > 0 ? ' has-unread' : ''}`}
      type="button"
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
      aria-haspopup="menu"
      data-tip="Notifications"
      onClick={(event) => toggleMenu(event.currentTarget, menu(), { placement: 'bottom-end' })}
    >
      <Icon name="bell" />
    </button>
  );
}
