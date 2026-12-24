import type { ReactNode } from 'react';
import { navigate } from '../app/router.js';
import { useAppStore } from '../app/store.js';
import { accountItems } from '../auth/account-menu.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Icon, Logo } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { NotificationBell } from './NotificationBell.js';
import { usePage } from '../ui/use-page.js';

/** The left column of the pages around the editor. */
export function Workspace({
  crumb,
  actions,
  search,
  page,
  children,
}: {
  crumb: string;
  actions?: ReactNode;
  search?: { value: string; onChange: (value: string) => void };
  page: 'files' | 'accounts';
  children: ReactNode;
}) {
  const user = useAppStore((state) => state.user)!;
  usePage(crumb, 'files');
  const item = (target: typeof page, path: string, icon: 'clock' | 'users', label: string) => (
    <button
      className="nav-item"
      type="button"
      aria-current={page === target ? 'page' : undefined}
      onClick={() => navigate(path)}
    >
      <Icon name={icon} />
      {label}
    </button>
  );
  return (
    <div className="fb">
      <nav className="fb-side" aria-label="Workspace">
        <div className="workspace-name">
          <Logo />
          Design Studio
        </div>
        {search && (
          <label className="fb-search">
            <Icon name="search" />
            <input
              type="search"
              placeholder="Search"
              aria-label="Search files"
              value={search.value}
              onChange={(event) => search.onChange(event.target.value)}
            />
          </label>
        )}
        {item('files', '/files', 'clock', 'Recents')}
        {user.isAdmin && item('accounts', '/admin', 'users', 'Accounts')}
        <div className="spacer" />
        <button
          className="me-row"
          type="button"
          aria-haspopup="menu"
          aria-label={`Your account, ${user.name}`}
          onClick={(event) => toggleMenu(event.currentTarget, accountItems())}
        >
          <Avatar name={user.name} color={personColor(user.id)} />
          <span className="who">
            {user.name}
            <small>{user.email}</small>
          </span>
          <Icon name="chevrons-up-down" className="i--sm" />
        </button>
      </nav>
      <main className="fb-main">
        <header className="fb-top">
          <h1 className="crumb">
            <span className="cur">{crumb}</span>
          </h1>
          <div className="fb-actions">
            <NotificationBell />
            {actions}
          </div>
        </header>
        <section className="fb-content">{children}</section>
      </main>
    </div>
  );
}
