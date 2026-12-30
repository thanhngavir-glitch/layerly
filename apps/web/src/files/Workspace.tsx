import { Fragment, type ReactNode } from 'react';
import { navigate } from '../app/router.js';
import { roleLabel } from '../app/roles.js';
import { useAppStore } from '../app/store.js';
import { accountItems } from '../auth/account-menu.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Icon, Logo, type IconName } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { REVIEWS_PATH } from '../features/psd-library/library.js';
import { FilesButton } from '../features/psd-sync/index.js';
import { NotificationBell } from './NotificationBell.js';
import { usePage } from '../ui/use-page.js';

type Crumb = { label: string; path: string };

/** How many of a long path stay in sight: where it starts, and the ones next to its end. */
const FIRST = 1;
const LAST = 2;

/** The pages above this one. The middle of a long path is in a menu, so that its end can be read. */
function Parents({ crumbs }: { crumbs: Crumb[] }) {
  const hidden = crumbs.slice(FIRST, -LAST);
  return crumbs.map(({ label, path }, index) => {
    if (index > FIRST && index < FIRST + hidden.length) return null;
    return (
      <Fragment key={path}>
        {index === FIRST && hidden.length > 0 ? (
          <button
            className="icon-btn"
            type="button"
            aria-haspopup="menu"
            aria-label="Folders in between"
            onClick={(event) =>
              toggleMenu(
                event.currentTarget,
                hidden.map((crumb) => ({ label: crumb.label, run: () => navigate(crumb.path) })),
              )
            }
          >
            <Icon name="ellipsis" />
          </button>
        ) : (
          <a
            href={path}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              navigate(path);
            }}
          >
            {label}
          </a>
        )}
        <span aria-hidden="true">/</span>
      </Fragment>
    );
  });
}

/** The left column of the pages around the editor. */
export function Workspace({
  crumb,
  parent,
  actions,
  search,
  page,
  children,
}: {
  crumb: string;
  /** The page above this one, or all of them from the top, shown in front of its name. */
  parent?: Crumb | Crumb[];
  actions?: ReactNode;
  search?: { value: string; onChange: (value: string) => void };
  page: 'files' | 'psd' | 'reviews' | 'accounts' | 'plugins';
  children: ReactNode;
}) {
  const user = useAppStore((state) => state.user)!;
  usePage(crumb, 'files');
  const item = (target: typeof page, path: string, icon: IconName, label: string) => (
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
          Layerly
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
        {item('psd', '/psd', 'layers', 'PSD Library')}
        {user.capabilities.review && item('reviews', REVIEWS_PATH, 'message-circle', 'Reviews')}
        {user.capabilities.manageAccounts && item('accounts', '/admin', 'users', 'Accounts')}
        {user.capabilities.manageAccounts && item('plugins', '/plugins', 'component', 'Plugins')}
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
            <small>
              {roleLabel(user.role)} · {user.email}
            </small>
          </span>
          <Icon name="chevrons-up-down" className="i--sm" />
        </button>
      </nav>
      <main className="fb-main">
        <header className="fb-top">
          <h1 className="crumb">
            <Parents crumbs={[parent ?? []].flat()} />
            <span className="cur">{crumb}</span>
          </h1>
          <div className="fb-actions">
            <FilesButton />
            <NotificationBell />
            {actions}
          </div>
        </header>
        <section className="fb-content">{children}</section>
      </main>
    </div>
  );
}
