import {
  ACTIONS,
  formatKeys,
  TOOL_REGISTRY,
  type ActionGroup,
  type EditorAction,
} from '@design-studio/editor-engine';
import { useMemo, useRef, useState } from 'react';
import { ModalLayer } from '../ui/Dialog.js';
import { Icon, type IconName } from '../ui/Icon.js';
import { runAction } from './menus.js';
import type { EditorSession } from './session.js';
import { TOOL_ICONS } from './Toolbar.js';

const GROUP_ICONS: Record<ActionGroup, IconName> = {
  Tools: 'mouse-pointer-2',
  View: 'eye',
  Zoom: 'search',
  Selection: 'square-dashed',
  Edit: 'pen-line',
  Text: 'type',
  Vector: 'pen-tool',
  Component: 'component',
  Arrange: 'layout-grid',
  File: 'file',
};
/** The rows that have a better icon than the one of their group. */
const ACTION_ICONS: Record<string, IconName> = {
  ...Object.fromEntries(TOOL_REGISTRY.map(({ id }) => [`tool-${id}`, TOOL_ICONS[id]])),
  'toggle-ui': 'panel-left',
  'minimize-ui': 'panel-left',
  'multiplayer-cursors': 'users',
  'memory-usage': 'info',
  'find-in-design': 'search',
  preferences: 'settings',
  shortcuts: 'keyboard',
  'zoom-fit': 'maximize-2',
  copy: 'copy',
  duplicate: 'copy',
  delete: 'trash-2',
  group: 'group',
  'frame-selection': 'frame',
  'toggle-locked': 'lock',
  'lock-ratio': 'link-2',
  'reset-instance': 'rotate-ccw',
  // The icon names say the axis, the actions say the direction.
  'flip-horizontal': 'flip-vertical-2',
  'flip-vertical': 'flip-horizontal-2',
  'rotate-90': 'rotate-cw',
  'rotate-clockwise': 'rotate-cw',
  'align-left': 'align-start-vertical',
  'align-center': 'align-center-vertical',
  'align-right': 'align-end-vertical',
  'align-top': 'align-start-horizontal',
  'align-middle': 'align-center-horizontal',
  'align-bottom': 'align-end-horizontal',
};

/** Matches words in any order, so "front bring" finds "Bring to front". */
function matches({ label, group }: EditorAction, words: string[]): boolean {
  const text = `${label} ${group}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

export function CommandPalette({
  session,
  onClose,
}: {
  session: EditorSession;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const found = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/);
    const isUsable = ({ id, isEnabled }: EditorAction) =>
      id !== 'actions' && (!isEnabled || isEnabled(session.controller));
    return ACTIONS.filter((action) => isUsable(action) && matches(action, words));
  }, [query, session]);

  const run = (action: EditorAction | undefined) => {
    if (!action) return;
    onClose();
    // Wait until the focus is back, for actions that open a field or a dialog.
    requestAnimationFrame(() => runAction(session, action));
  };
  const go = (index: number) => {
    const next = (index + found.length) % found.length;
    setActive(next);
    list.current?.querySelectorAll('[role=option]')[next]?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <ModalLayer onClose={onClose} className="scrim--clear">
      <div className="palette" role="dialog" aria-modal="true" aria-label="Actions">
        <div className="palette__search">
          <Icon name="search" />
          <input
            placeholder="Search actions and tools"
            aria-label="Search actions and tools"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={found[active] && `palette-${found[active].id}`}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              const isToggle = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
              if (isToggle) onClose();
              else if (event.key === 'ArrowDown') go(active + 1);
              else if (event.key === 'ArrowUp') go(active - 1);
              else if (event.key === 'Enter' && !event.nativeEvent.isComposing) run(found[active]);
              else return;
              event.preventDefault();
            }}
          />
          <span className="kbd">esc</span>
        </div>
        <div ref={list} className="palette__list" id="palette-list" role="listbox" aria-label="Actions">
          {found.map((action, index) => (
            <div key={action.id} role="presentation">
              {action.group !== found[index - 1]?.group && (
                <div className="palette__group" role="presentation">
                  {action.group}
                </div>
              )}
              <button
                className={`palette__item${index === active ? ' is-active' : ''}`}
                id={`palette-${action.id}`}
                type="button"
                role="option"
                aria-selected={index === active}
                tabIndex={-1}
                onPointerMove={() => setActive(index)}
                onClick={() => run(action)}
              >
                <Icon name={ACTION_ICONS[action.id] ?? GROUP_ICONS[action.group]} />
                <span>{action.label}</span>
                {action.isOn?.(session.controller) && (
                  <span className="palette__on">
                    <Icon name="check" className="i--sm" />
                    <span className="sr-only">On</span>
                  </span>
                )}
                {action.keys[0] && (
                  <span className="kbd-hint">{formatKeys(action.keys[0], session.mac)}</span>
                )}
              </button>
            </div>
          ))}
          {found.length === 0 && <div className="palette__empty">No action matches “{query}”.</div>}
        </div>
        <div className="palette__foot">
          <span>
            <span className="kbd">↑</span> <span className="kbd">↓</span> to navigate
          </span>
          <span>
            <span className="kbd">↵</span> to run
          </span>
        </div>
      </div>
    </ModalLayer>
  );
}
