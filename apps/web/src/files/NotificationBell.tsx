import { useEffect } from 'react';
import { filePath } from '../app/links.js';
import { describeNotification, loadNotifications, markRead, notifications } from '../app/notifications.js';
import { navigate } from '../app/router.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import { timeAgo } from './relative-time.js';

const REFRESH_MS = 30_000;
const MAX_SHOWN = 12;

/** Mentions and replies. There is no live connection outside of a file, so it asks now and then. */
export function NotificationBell() {
  const items = useSignal(notifications);
  useEffect(() => {
    const load = () => {
      if (document.visibilityState === 'visible') void loadNotifications().catch(() => undefined);
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, []);

  const unread = items.filter(({ read }) => !read).length;
  const menu = (): MenuItem[] => [
    { heading: 'Notifications' },
    ...items.slice(0, MAX_SHOWN).map((item): MenuItem => ({
      label: `${describeNotification(item)} · ${timeAgo(item.createdAt)}`,
      icon: item.kind === 'mention' ? 'at-sign' : 'message-circle',
      run: () => navigate(filePath(item.fileId, item.threadId)),
    })),
    ...(items.length === 0 ? [{ label: 'Nothing new', disabled: true }] : []),
    'separator',
    {
      label: 'Mark all as read',
      disabled: unread === 0,
      run: () => void markRead().catch(() => undefined),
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
