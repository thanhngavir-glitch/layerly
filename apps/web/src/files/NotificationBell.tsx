import { useEffect } from 'react';
import { filePath } from '../app/links.js';
import {
  describeNotification,
  describePsdComment,
  describePsdNotice,
  loadNotifications,
  loadPsdCommentNotices,
  loadPsdNotices,
  markPsdCommentsRead,
  markPsdNoticesRead,
  markRead,
  notifications,
  psdCommentNotices,
  psdNotices,
} from '../app/notifications.js';
import { navigate } from '../app/router.js';
import { viewerPath } from '../features/psd-library/library.js';
import { watchLibrary } from '../features/psd-library/live-updates.js';
import { openSyncDialog } from '../features/psd-sync/dialogs-state.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import { timeAgo } from './relative-time.js';

const REFRESH_MS = 30_000;
const MAX_SHOWN = 12;

/**
 * Mentions, replies, and what happens to Photoshop files. The server tells when something about
 * those changes. It does not for design files, so the page asks for them now and then.
 */
export function NotificationBell() {
  const comments = useSignal(notifications);
  const notices = useSignal(psdNotices);
  const psdComments = useSignal(psdCommentNotices);
  useEffect(() => {
    const loadComments = () => void loadPsdCommentNotices().catch(() => undefined);
    const loadNotices = () => {
      void loadPsdNotices().catch(() => undefined);
      loadComments();
    };
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      void loadNotifications().catch(() => undefined);
      loadNotices();
    };
    load();
    const unwatch = watchLibrary(({ about }) => {
      if (about === 'comments') loadComments();
      else if (!about) loadNotices();
    });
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
      read: item.read || item.resolved,
      run: () => navigate(filePath(item.fileId, item.threadId)),
    })),
    ...psdComments.map((item) => ({
      label: describePsdComment(item),
      icon: item.kind === 'mention' ? ('at-sign' as const) : ('message-circle' as const),
      createdAt: item.createdAt,
      read: item.read || item.resolved,
      run: () => {
        void markPsdCommentsRead(item.threadId).catch(() => undefined);
        navigate(viewerPath(item.psd.id, item.threadId));
      },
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
        void markPsdCommentsRead().catch(() => undefined);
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
