import { formatKeys, SHORTCUT_REGISTRY, type ActionGroup } from '@design-studio/editor-engine';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ui/Icon.js';
import type { EditorSession } from './session.js';

const GROUPS = [...new Set(SHORTCUT_REGISTRY.map((row) => row.group))];

export function ShortcutsSheet({
  session,
  onClose,
}: {
  session: EditorSession;
  onClose: () => void;
}) {
  const [group, setGroup] = useState<ActionGroup>(GROUPS[0]!);
  return createPortal(
    <div className="shortcuts" role="dialog" aria-label="Keyboard shortcuts">
      <div className="shortcuts__head">
        <span className="shortcuts__title">Keyboard shortcuts</span>
        <div className="tabs" role="tablist" aria-label="Shortcut groups">
          {GROUPS.map((name) => (
            <button
              key={name}
              className="tab"
              role="tab"
              type="button"
              aria-selected={name === group}
              onClick={() => setGroup(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className="icon-btn"
          type="button"
          aria-label="Close keyboard shortcuts"
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="shortcuts__body" role="tabpanel" aria-label={group}>
        {SHORTCUT_REGISTRY.filter((row) => row.group === group).map((row) => (
          <div key={row.id} className="sc">
            <span>{row.label}</span>
            <span className="keys">
              <span className="kbd">{formatKeys(row.keys, session.mac)}</span>
            </span>
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}
