import { Signal } from '@design-studio/editor-engine';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon.js';
import { place, pointAnchor, type Anchor, type Placement } from './placement.js';
import { useSignal } from './use-signal.js';

export type MenuItem =
  | 'separator'
  | { heading: string }
  | {
      label: string;
      /** A second line that says what it means. */
      detail?: string;
      keys?: string;
      icon?: IconName;
      checked?: boolean;
      disabled?: boolean;
      danger?: boolean;
      items?: MenuItem[];
      run?: () => void;
    };
type Command = Exclude<MenuItem, 'separator' | { heading: string }>;
type OpenMenu = {
  items: MenuItem[];
  anchor: Anchor;
  placement: Placement;
  compact: boolean;
  /** The button that opened the menu, or where the focus was. */
  origin: HTMLElement | null;
  button: HTMLElement | null;
  key: number;
};

const current = new Signal<OpenMenu | undefined>(undefined);
let count = 0;

function isCommand(item: MenuItem): item is Command {
  return item !== 'separator' && 'label' in item;
}

export function closeMenu({ restoreFocus = false } = {}): void {
  const menu = current.value;
  if (!menu) return;
  menu.button?.setAttribute('aria-expanded', 'false');
  current.publish(undefined);
  if (restoreFocus) menu.origin?.focus({ preventScroll: true });
}

function open(menu: Omit<OpenMenu, 'key' | 'origin'>): void {
  closeMenu();
  const origin = menu.button ?? (document.activeElement as HTMLElement | null);
  menu.button?.setAttribute('aria-expanded', 'true');
  current.publish({ ...menu, origin, key: (count += 1) });
}

/** Opens below a button, or closes the menu when the button already shows it. */
export function toggleMenu(
  button: HTMLElement,
  items: MenuItem[],
  { placement = 'bottom-start' as Placement, compact = false } = {},
): void {
  if (current.value?.button === button) return closeMenu();
  open({ items, anchor: button.getBoundingClientRect(), placement, compact, button });
}

export function openMenuAt(x: number, y: number, items: MenuItem[], compact = false): void {
  open({ items, anchor: pointAnchor(x, y), placement: 'bottom-start', compact, button: null });
}

export function useMenuOpen(): boolean {
  return useSignal(current) !== undefined;
}

/** Shows the open menu. The app renders it once. */
export function MenuHost() {
  const menu = useSignal(current);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (host.current?.contains(target) || menu.button?.contains(target)) return;
      closeMenu();
    };
    const close = () => closeMenu();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  if (!menu) return null;
  return createPortal(
    <div ref={host} onContextMenu={(event) => event.preventDefault()}>
      <MenuList
        key={menu.key}
        items={menu.items}
        anchor={menu.anchor}
        placement={menu.placement}
        compact={menu.compact}
        takesFocus
        onLeave={() => closeMenu({ restoreFocus: true })}
      />
    </div>,
    document.body,
  );
}

type MenuListProps = {
  items: MenuItem[];
  anchor: Anchor;
  placement: Placement;
  compact: boolean;
  takesFocus: boolean;
  isSub?: boolean;
  onLeave: () => void;
};

const SUBMENU_DELAY_MS = 90;

function MenuList({ items, anchor, placement, compact, takesFocus, isSub, onLeave }: MenuListProps) {
  const element = useRef<HTMLDivElement>(null);
  const [submenu, setSubmenu] = useState<{ index: number; anchor: Anchor; takesFocus: boolean }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const buttons = () => [
    ...element.current!.querySelectorAll<HTMLElement>(':scope > .menu__item:not([aria-disabled=true])'),
  ];
  const focus = (index: number) => {
    const all = buttons();
    all[(index + all.length) % all.length]?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    place(element.current!, anchor, placement);
    if (takesFocus) focus(0);
    return () => clearTimeout(timer.current);
  }, []);

  const openSubmenu = (index: number, button: HTMLElement, focusFirst: boolean) =>
    setSubmenu({ index, anchor: button.getBoundingClientRect(), takesFocus: focusFirst });
  const activate = (item: Command, index: number, button: HTMLElement) => {
    if (item.disabled) return;
    if (item.items) return openSubmenu(index, button, true);
    closeMenu({ restoreFocus: true });
    item.run?.();
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    // The menu keeps every key to itself, so shortcuts do not run behind it.
    event.stopPropagation();
    const at = buttons().indexOf(document.activeElement as HTMLElement);
    const active = document.activeElement as HTMLElement;
    const index = Number(active.dataset.index);
    const item = items[index];
    const handled: Record<string, () => void> = {
      ArrowDown: () => focus(at + 1),
      ArrowUp: () => focus(at - 1),
      Home: () => focus(0),
      End: () => focus(-1),
      Tab: () => undefined,
      Escape: onLeave,
      ArrowLeft: () => isSub && onLeave(),
      ArrowRight: () => item && isCommand(item) && item.items && openSubmenu(index, active, true),
    };
    const run = handled[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  };

  const hasChecks = items.some((item) => isCommand(item) && item.checked !== undefined);
  const parentItem = submenu && items[submenu.index];
  return (
    <>
      <div
        ref={element}
        className={`menu${compact && !hasChecks ? ' menu--compact' : ''}`}
        role="menu"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {items.map((item, index) => {
          if (item === 'separator') return <div key={index} className="menu__sep" role="separator" />;
          if (!isCommand(item))
            return (
              <div key={index} className="menu__heading">
                {item.heading}
              </div>
            );
          const { label, detail, keys, icon, checked, disabled, danger } = item;
          const classes = ['menu__item'];
          if (item.items) classes.push('has-sub');
          if (detail) classes.push('has-detail');
          if (danger) classes.push('is-danger');
          if (submenu?.index === index) classes.push('is-active');
          return (
            <button
              key={index}
              type="button"
              className={classes.join(' ')}
              role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={checked}
              aria-disabled={disabled || undefined}
              aria-haspopup={item.items ? 'menu' : undefined}
              aria-keyshortcuts={keys}
              tabIndex={-1}
              data-index={index}
              onClick={(event) => activate(item, index, event.currentTarget)}
              onPointerEnter={(event) => {
                const button = event.currentTarget;
                if (!disabled) button.focus({ preventScroll: true });
                clearTimeout(timer.current);
                timer.current = setTimeout(() => {
                  if (item.items && !disabled) openSubmenu(index, button, false);
                  else setSubmenu(undefined);
                }, SUBMENU_DELAY_MS);
              }}
            >
              {icon && (
                <span className="lead">
                  <Icon name={icon} />
                </span>
              )}
              <span className="label">
                {label}
                {detail && <small>{detail}</small>}
              </span>
              {keys && (
                <span className="kbd-hint" aria-hidden="true">
                  {keys}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {submenu && parentItem && isCommand(parentItem) && (
        <MenuList
          key={submenu.index}
          items={parentItem.items!}
          anchor={submenu.anchor}
          placement="right-start"
          compact={compact}
          takesFocus={submenu.takesFocus}
          isSub
          onLeave={() => {
            const { index } = submenu;
            setSubmenu(undefined);
            element.current
              ?.querySelector<HTMLElement>(`:scope > [data-index="${index}"]`)
              ?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
