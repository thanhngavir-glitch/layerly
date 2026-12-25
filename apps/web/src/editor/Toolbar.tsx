import {
  actionById,
  formatKeys,
  TOOL_REGISTRY,
  toolById,
  type ToolGroup,
  type ToolId,
} from '@design-studio/editor-engine';
import { useRef } from 'react';
import { notifications } from '../app/notifications.js';
import { Icon, type IconName } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import { runAction } from './menus.js';
import type { EditorSession } from './session.js';
import { VectorToolbar } from './VectorToolbar.js';

export const TOOL_ICONS: Record<ToolId, IconName> = {
  move: 'mouse-pointer-2',
  hand: 'hand',
  scale: 'scaling',
  frame: 'frame',
  section: 'square-dashed',
  rectangle: 'square',
  line: 'minus',
  arrow: 'move-up-right',
  ellipse: 'circle',
  polygon: 'triangle',
  star: 'star',
  pen: 'pen-tool',
  pencil: 'pencil',
  text: 'type',
  comment: 'message-circle',
};
const GROUPS: [ToolGroup, string, ToolId][] = [
  ['move', 'Move tools', 'move'],
  ['region', 'Region tools', 'frame'],
  ['shape', 'Shape tools', 'rectangle'],
  ['creation', 'Creation tools', 'pen'],
  ['text', 'Text tools', 'text'],
  ['comment', 'Comment tools', 'comment'],
];

export function Toolbar({ session }: { session: EditorSession }) {
  const { controller, mac } = session;
  const active = useSignal(controller.tool);
  const locked = useSignal(controller.lockedTool);
  const { keepTool } = useSignal(controller.settings);
  // Each group keeps showing the tool that was used last.
  const lastUsed = useRef(new Map<ToolGroup, ToolId>());
  lastUsed.current.set(toolById(active).group, active);
  useSignal(controller.modes);
  const hasNews = useSignal(notifications).some(
    ({ read, resolved, fileId }) => !read && !resolved && fileId === session.fileId,
  );
  const { vectorEditing } = controller;
  if (vectorEditing) return <VectorToolbar session={session} editing={vectorEditing} />;

  const choose = (tool: ToolId) => {
    controller.setTool(tool);
    session.focusCanvas();
  };
  const menuOf = (group: ToolGroup): MenuItem[] => {
    const tools = TOOL_REGISTRY.filter((tool) => tool.group === group).map(
      (tool): MenuItem => ({
        label: tool.label,
        keys: tool.shortcut ? formatKeys(tool.shortcut, mac) : undefined,
        icon: TOOL_ICONS[tool.id],
        run: () => choose(tool.id),
      }),
    );
    if (group !== 'shape') return tools;
    const image = actionById('place-image');
    return [
      ...tools,
      'separator',
      {
        label: 'Image…',
        keys: formatKeys(image.keys[0]!, mac),
        icon: 'image',
        run: () => runAction(session, image),
      },
    ];
  };
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      {GROUPS.map(([group, label, first]) => {
        const shown = toolById(lastUsed.current.get(group) ?? first);
        const isLocked = active === shown.id && locked === shown.id;
        const note = isLocked
          ? 'Stays selected until you press V or Esc'
          : shown.canRepeat && !keepTool && 'Double-click to keep it selected';
        return (
          <div key={group} className="tool-group">
            <button
              className={`tool${group === 'comment' && hasNews ? ' has-unread' : ''}${isLocked ? ' is-locked' : ''}`}
              type="button"
              aria-pressed={active === shown.id}
              aria-label={shown.label}
              aria-description={isLocked ? note || undefined : undefined}
              data-tip={shown.label}
              data-tip-note={note || undefined}
              data-keys={shown.shortcut || undefined}
              data-tip-place="top-center"
              onClick={() => choose(shown.id)}
              onDoubleClick={() => controller.lockTool(shown.id)}
            >
              <Icon name={TOOL_ICONS[shown.id]} />
              {isLocked && <Icon name="lock" className="tool__lock" />}
            </button>
            {menuOf(group).length > 1 && (
              <button
                className="tool-caret"
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded="false"
                data-tip={label}
                data-tip-place="top-center"
                onClick={(event) =>
                  toggleMenu(
                    event.currentTarget,
                    menuOf(group),
                    { placement: 'top-center' },
                  )
                }
              >
                <Icon name="chevron-down" />
              </button>
            )}
          </div>
        );
      })}
      <span className="toolbar__sep" />
      <button
        className="tool"
        type="button"
        aria-label="Actions"
        data-tip="Actions"
        data-keys={formatKeys('⌘K', mac)}
        data-tip-place="top-center"
        onClick={() => session.changeLayout({ dialog: 'actions' })}
      >
        <Icon name="command" />
      </button>
    </div>
  );
}
