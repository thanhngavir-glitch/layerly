import { isInsideInstance } from '@design-studio/document';
import { actionById, formatKeys, type EditorAction } from '@design-studio/editor-engine';
import type { Point } from '@design-studio/geometry';
import { accountItems, themeItems } from '../auth/account-menu.js';
import { copyLink, filePath } from '../app/links.js';
import { copyName, copyText, textsCopied } from '../ui/copy-text.js';
import type { MenuItem } from '../ui/Menu.js';
import type { EditorSession } from './session.js';

type Change = { label?: string; run?: () => void };

export function runAction(session: EditorSession, action: EditorAction): void {
  session.focusCanvas();
  action.run(session.controller);
}

/** A menu entry for an action, with its shortcut and greyed out when it cannot be used now. */
function item(session: EditorSession, id: string, change: Change = {}): MenuItem {
  const action = actionById(id);
  const { controller, mac } = session;
  return {
    label: change.label ?? action.label,
    keys: action.keys[0] && formatKeys(action.keys[0], mac),
    checked: action.isOn?.(controller),
    disabled: action.isEnabled ? !action.isEnabled(controller) : false,
    run: () => {
      if (!change.run) return runAction(session, action);
      session.focusCanvas();
      change.run();
    },
  };
}

export function runActionById(session: EditorSession, id: string): void {
  runAction(session, actionById(id));
}

export function menuItems(session: EditorSession, ...ids: (string | MenuItem)[]): MenuItem[] {
  return ids.map((id) => {
    if (typeof id !== 'string' || id === 'separator') return id as MenuItem;
    return item(session, id);
  });
}

export function copyLinkItem({ fileId }: EditorSession): MenuItem {
  return { label: 'Copy link', run: () => copyLink(filePath(fileId)) };
}

function visibilityItems(session: EditorSession): MenuItem[] {
  const nodes = session.controller.selectedNodes();
  const isHidden = nodes.length > 0 && nodes.every((node) => !node.properties.visible);
  const isLocked = nodes.length > 0 && nodes.every((node) => node.properties.locked);
  return [
    item(session, 'toggle-visible', { label: isHidden ? 'Show' : 'Hide' }),
    item(session, 'toggle-locked', { label: isLocked ? 'Unlock' : 'Lock' }),
  ];
}

function pasteHere(session: EditorSession, at?: Point): MenuItem {
  if (!at) return item(session, 'paste');
  return item(session, 'paste', {
    label: 'Paste here',
    run: () => session.controller.pasteAt(at),
  });
}

/** What can be done with the selected layers as components, or as instances. */
function componentItems(session: EditorSession): MenuItem[] {
  const { controller } = session;
  const { components } = controller.commands;
  const nodes = controller.selectedNodes();
  if (nodes.some(({ id, component }) => component !== undefined || isInsideInstance(id))) {
    const ids = ['go-to-component', 'reset-instance', 'detach-instance'];
    if (controller.canRestoreComponent()) ids.splice(1, 0, 'restore-component');
    return [...menuItems(session, ...ids), 'separator'];
  }
  const ids = nodes.map(({ id }) => id);
  const { properties } = controller.commands;
  const actions = [
    ...(components.canCreate(ids) ? ['create-component'] : []),
    ...(components.canCreate(ids) && ids.length > 1 ? ['create-components'] : []),
    ...(properties.canCombine(ids) ? ['combine-variants'] : []),
    ...(ids.length === 1 && /^COMPONENT/.test(nodes[0]!.type) ? ['add-variant'] : []),
  ];
  return actions.length > 0 ? [...menuItems(session, ...actions), 'separator'] : [];
}

/** Only the words, for other programs. Reading is allowed to everybody. */
function copyTextItems(session: EditorSession): MenuItem[] {
  const words = session.wordsOf(session.controller.selection.value.nodeIds);
  if (words.length === 0) return [];
  const copy = () => void copyText(words.join('\n'), { done: textsCopied(words.length) });
  return [{ label: 'Copy text', run: copy }];
}

function copyNameItems(session: EditorSession): MenuItem[] {
  const [node, ...others] = session.controller.selectedNodes();
  if (!node || others.length > 0) return [];
  return [{ label: 'Copy name', run: () => copyName(node.name) }];
}

/** The menu of the selected layers. `at` is where on the canvas it was opened. */
export function layerItems(session: EditorSession, at?: Point): MenuItem[] {
  return [
    item(session, 'copy'),
    ...copyTextItems(session),
    pasteHere(session, at),
    ...menuItems(session, 'duplicate', 'copy-as-png', 'copy-as-svg', 'separator'),
    ...menuItems(session, 'bring-to-front', 'bring-forward', 'send-backward', 'send-to-back'),
    'separator',
    item(session, 'group', { label: 'Group selection' }),
    ...menuItems(session, 'frame-selection', 'ungroup', 'edit-points', 'rename'),
    ...copyNameItems(session),
    'separator',
    ...componentItems(session),
    ...visibilityItems(session),
    'separator',
    ...menuItems(session, 'flip-horizontal', 'flip-vertical', 'separator', 'export', 'delete'),
  ];
}

export function canvasItems(session: EditorSession, at: Point): MenuItem[] {
  return [
    pasteHere(session, at),
    item(session, 'select-all'),
    'separator',
    ...menuItems(session, 'zoom-fit', 'zoom-100', 'separator', 'toggle-ui'),
    ...menuItems(session, 'toggle-comments', 'multiplayer-cursors'),
  ];
}

export function zoomItems(session: EditorSession): MenuItem[] {
  const zoomTo = (percent: number): MenuItem => ({
    label: `Zoom to ${percent}%`,
    run: () => session.controller.zoomTo(percent / 100),
  });
  return [
    ...menuItems(session, 'zoom-in', 'zoom-out', 'zoom-fit', 'zoom-selection'),
    zoomTo(50),
    item(session, 'zoom-100'),
    zoomTo(200),
    zoomTo(800),
    'separator',
    ...menuItems(session, 'toggle-comments', 'multiplayer-cursors'),
  ];
}

export function helpItems(session: EditorSession): MenuItem[] {
  return [item(session, 'shortcuts')];
}

function preferenceItems(session: EditorSession): MenuItem[] {
  const { controller } = session;
  const { store } = controller;
  const { keyboardLayout, wheelZooms, invertZoom } = controller.settings.value;
  return [
    { label: 'Theme', items: themeItems() },
    {
      label: 'Keyboard layout',
      items: [
        {
          label: 'Follow the typed character',
          checked: keyboardLayout === 'character',
          run: () => controller.changeSettings({ keyboardLayout: 'character' }),
        },
        {
          label: 'US key positions',
          checked: keyboardLayout === 'position',
          run: () => controller.changeSettings({ keyboardLayout: 'position' }),
        },
      ],
    },
    {
      label: 'Color profile',
      items: [
        {
          label: 'sRGB',
          checked: store.colorProfile === 'srgb',
          run: () => store.setColorProfile('srgb'),
        },
        {
          label: 'Display P3',
          checked: store.colorProfile === 'display-p3',
          run: () => store.setColorProfile('display-p3'),
        },
      ],
    },
    'separator',
    item(session, 'keep-tool'),
    {
      label: 'Zoom with scroll wheel',
      checked: wheelZooms,
      run: () => controller.changeSettings({ wheelZooms: !wheelZooms }),
    },
    {
      label: 'Invert zoom direction',
      checked: invertZoom,
      run: () => controller.changeSettings({ invertZoom: !invertZoom }),
    },
    'separator',
    item(session, 'preferences', { label: 'All preferences…' }),
  ];
}

export function mainMenuItems(session: EditorSession): MenuItem[] {
  return [
    item(session, 'back-to-files'),
    'separator',
    item(session, 'actions', { label: 'Actions…' }),
    'separator',
    {
      label: 'File',
      items: [item(session, 'new-file'), item(session, 'place-image'), item(session, 'export'), 'separator', copyLinkItem(session)],
    },
    {
      label: 'Edit',
      items: menuItems(
        session,
        ...['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'duplicate', 'delete'],
        ...['separator', 'copy-as-png', 'copy-as-svg'],
        ...['separator', 'find-in-design'],
        ...['separator', 'select-all', 'select-none', 'select-children', 'select-parent'],
        ...['select-next', 'select-previous'],
      ),
    },
    {
      label: 'View',
      items: [
        ...menuItems(session, 'zoom-in', 'zoom-out', 'zoom-100', 'zoom-fit', 'zoom-selection'),
        'separator',
        ...menuItems(session, 'zoom-previous-frame', 'zoom-next-frame'),
        ...menuItems(session, 'find-previous-frame', 'find-next-frame'),
        ...menuItems(session, 'previous-page', 'next-page', 'separator'),
        ...menuItems(
          session,
          'toggle-comments',
          'multiplayer-cursors',
          'toggle-ui',
          'minimize-ui',
          'separator',
          'memory-usage',
        ),
      ],
    },
    {
      label: 'Object',
      items: [
        item(session, 'group', { label: 'Group selection' }),
        ...menuItems(session, 'ungroup', 'frame-selection', 'separator', 'edit-points', 'rename', 'lock-ratio'),
        'separator',
        ...menuItems(session, 'create-component', 'create-components', 'combine-variants', 'add-variant'),
        ...menuItems(session, 'go-to-component'),
        ...menuItems(session, 'restore-component', 'reset-instance', 'detach-instance', 'separator'),
        ...visibilityItems(session),
        'separator',
        ...menuItems(session, 'flip-horizontal', 'flip-vertical', 'rotate-90'),
        ...menuItems(session, 'rotate-clockwise', 'rotate-counterclockwise'),
      ],
    },
    {
      label: 'Text',
      items: menuItems(
        session,
        ...['text-left', 'text-center', 'text-right', 'text-justify', 'separator'],
        ...['text-top', 'text-middle', 'text-bottom'],
      ),
    },
    {
      label: 'Arrange',
      items: menuItems(
        session,
        ...['bring-to-front', 'bring-forward', 'send-backward', 'send-to-back', 'separator'],
        ...['align-left', 'align-center', 'align-right'],
        ...['align-top', 'align-middle', 'align-bottom'],
      ),
    },
    'separator',
    { label: 'Preferences', items: preferenceItems(session) },
    { label: 'Help and account', items: [...helpItems(session), 'separator', ...accountItems()] },
  ];
}
