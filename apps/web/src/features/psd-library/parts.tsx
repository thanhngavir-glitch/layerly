import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { copyText } from '../../ui/copy-text.js';
import { Icon, type IconName } from '../../ui/Icon.js';
import { openMenuAt, type MenuItem } from '../../ui/Menu.js';

type CardActions = {
  open: () => void;
  /** Without an event when a menu opens. */
  select: (event?: MouseEvent) => void;
  toggle?: () => void;
  menu: () => MenuItem[];
  rename?: () => void;
  remove?: () => void;
};

/** Mouse and keys work on a card the same way they do in the list of design files. */
export function cardProps({ open, select, toggle, menu, rename, remove }: CardActions) {
  return {
    tabIndex: 0,
    onClick: (event: MouseEvent) => select(event),
    onDoubleClick: open,
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      select();
      openMenuAt(event.clientX, event.clientY, menu(), true);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === 'Enter') open();
      else if (event.key === ' ' && toggle) toggle();
      else if (event.key === 'F2' && rename) rename();
      else if ((event.key === 'Delete' || event.key === 'Backspace') && remove) remove();
      else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        const box = event.currentTarget.getBoundingClientRect();
        openMenuAt(box.left + 48, box.top + 48, menu(), true);
      } else return;
      event.preventDefault();
    },
  };
}

export function MoreButton({ name, items }: { name: string; items: () => MenuItem[] }) {
  return (
    <button
      className="icon-btn"
      type="button"
      aria-label={`More actions for ${name}`}
      aria-haspopup="menu"
      onClick={(event) => {
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        openMenuAt(box.left, box.bottom + 4, items(), true);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Icon name="ellipsis" />
    </button>
  );
}

/** The folders around something. */
export function PlaceNote({ place }: { place: string }) {
  return <span className="fcard__meta psd-place">in {place}</span>;
}

export function EmptyState({
  icon,
  isProblem = false,
  children,
}: {
  icon: IconName;
  isProblem?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="fb-empty" role={isProblem ? 'alert' : undefined}>
      <Icon name={icon} />
      {children}
    </div>
  );
}

export function LoadFailure({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <EmptyState icon="circle-alert" isProblem>
      <div>{text}</div>
      <button className="btn btn--secondary btn--md" type="button" onClick={onRetry}>
        Try again
      </button>
    </EmptyState>
  );
}

export function copyLink(path: string): void {
  void copyText(window.location.origin + path, {
    done: 'Link copied',
    failed: 'The link could not be copied',
  });
}
