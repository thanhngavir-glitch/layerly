import { actionById, formatKeys } from '@design-studio/editor-engine';
import { Icon, type IconName } from '../ui/Icon.js';
import { runAction } from './menus.js';
import type { EditorSession } from './session.js';

/** A button with an icon for an action, greyed out when it cannot be used now. */
export function ActionButton({
  session,
  id,
  icon,
  className,
}: {
  session: EditorSession;
  id: string;
  icon: IconName;
  className?: string;
}) {
  const action = actionById(id);
  return (
    <button
      className={className}
      type="button"
      aria-label={action.label}
      data-tip={action.label}
      data-keys={action.keys[0] && formatKeys(action.keys[0], session.mac)}
      disabled={action.isEnabled ? !action.isEnabled(session.controller) : false}
      onClick={() => runAction(session, action)}
    >
      <Icon name={icon} />
    </button>
  );
}
