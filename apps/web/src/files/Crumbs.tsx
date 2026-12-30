import { Fragment } from 'react';
import { navigate } from '../app/router.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import './crumbs.css';

export type Crumb = { label: string; path: string };

/** How many pages above the current one stay in sight, next to the first and next to the last. */
const FIRST = 1;
const LAST = 2;

/**
 * The name of a page, after the pages above it. All of those are in a menu as well, which takes the
 * place of the middle of a long path, and of everything where there is little room.
 */
export function Crumbs({ parents, name }: { parents: readonly Crumb[]; name: string }) {
  const isLong = parents.length > FIRST + LAST;
  const link = ({ label, path }: Crumb) => (
    <Fragment key={path}>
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
      <span aria-hidden="true">/</span>
    </Fragment>
  );
  return (
    <h1 className={`crumb${parents.length > FIRST ? ' crumb--folds' : ''}`}>
      {parents.slice(0, FIRST).map(link)}
      {parents.length > FIRST && (
        <button
          className={`icon-btn crumb__more${isLong ? ' is-long' : ''}`}
          type="button"
          aria-haspopup="menu"
          aria-label="Folders above"
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              parents.map(({ label, path }) => ({ label, run: () => navigate(path) })),
            )
          }
        >
          <Icon name="ellipsis" />
        </button>
      )}
      {isLong && <span aria-hidden="true">/</span>}
      {parents.slice(isLong ? -LAST : FIRST).map(link)}
      <span className="cur">{name}</span>
    </h1>
  );
}
