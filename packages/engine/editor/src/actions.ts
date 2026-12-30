import type { NodeProperties } from '@design-studio/document';
import type { AlignEdge, ZOrder } from './commands.js';
import type { EditorController } from './controller.js';
import { TOOL_REGISTRY } from './tools.js';
import { hasPoints } from './vector-editing.js';

export type ActionGroup = 'Tools' | 'View' | 'Zoom' | 'Selection' | 'Edit' | 'Text' | 'Vector' | 'Component' | 'Arrange' | 'File';
/** Actions that belong to the window around the canvas. The app decides what they do. */
export type AppActionId =
  | 'actions'
  | 'find-in-design'
  | 'place-image'
  | 'export'
  | 'save-to-psd'
  | 'copy-as-png'
  | 'copy-as-svg'
  | 'toggle-ui'
  | 'minimize-ui'
  | 'shortcuts'
  | 'memory-usage'
  | 'preferences'
  | 'toggle-theme'
  | 'color-profile'
  | 'rename'
  | 'new-file'
  | 'back-to-files';
export type EditorAction = {
  id: string;
  /** The name in the shortcut sheet, the menus and the command palette. */
  label: string;
  group: ActionGroup;
  /** The first one is shown. Written with ⌘ ⇧ ⌥ ⌃ followed by the key. */
  keys: string[];
  run(controller: EditorController): void;
  isEnabled?(controller: EditorController): boolean;
  /** For what can be switched on and off. */
  isOn?(controller: EditorController): boolean;
  /** Keeps going while the keys are held down. */
  repeats?: boolean;
};

const hasSelection = (c: EditorController) => c.selection.value.nodeIds.length > 0;
const selected = (c: EditorController) => c.selection.value.nodeIds;
/** Whether nothing that is selected can only be moved. */
const canTurn = (c: EditorController) => hasSelection(c) && !selected(c).some((id) => c.isFixed(id));

/** Actions of the window that work on the selected layers. */
const ON_SELECTION: readonly AppActionId[] = ['rename', 'copy-as-png', 'copy-as-svg'];

function app(id: AppActionId, label: string, group: ActionGroup, keys: string[] = []): EditorAction {
  return {
    id,
    label,
    group,
    keys,
    run: (c) => c.host[id]?.(),
    isEnabled: (c) => Boolean(c.host[id]) && (!ON_SELECTION.includes(id) || hasSelection(c)),
  };
}

function align(edge: AlignEdge, label: string, key: string): EditorAction {
  return {
    id: `align-${edge}`,
    label,
    group: 'Arrange',
    keys: [key],
    run: (c) => c.commands.align(selected(c), edge),
    isEnabled: (c) => c.canAlign(),
  };
}

const hasText = (c: EditorController) => c.selectedNodes().some(({ type }) => type === 'TEXT');

function textAlign(
  value: NodeProperties['textStyle']['textAlign'],
  id: string,
  label: string,
  key: string,
): EditorAction {
  return {
    id,
    label,
    group: 'Text',
    keys: [key],
    run: (c) => c.commands.setTextLayout(selected(c), { textAlign: value }),
    isEnabled: hasText,
  };
}

function verticalAlign(
  value: NodeProperties['textStyle']['verticalAlign'],
  id: string,
  label: string,
): EditorAction {
  return {
    id,
    label,
    group: 'Text',
    keys: [],
    run: (c) => c.commands.setTextLayout(selected(c), { verticalAlign: value }),
    isEnabled: hasText,
  };
}

function order(where: ZOrder, id: string, label: string, key: string): EditorAction {
  return {
    id,
    label,
    group: 'Arrange',
    keys: [key],
    run: (c) => c.commands.reorder(selected(c), where),
    isEnabled: hasSelection,
  };
}

/** The single source for menus, the command palette, the shortcut sheet and the keyboard. */
export const ACTIONS: EditorAction[] = [
  ...TOOL_REGISTRY.map(
    (tool): EditorAction => ({
      id: `tool-${tool.id}`,
      label: tool.label,
      group: 'Tools',
      keys: tool.shortcut ? [tool.shortcut] : [],
      run: (c) => c.setTool(tool.id),
    }),
  ),
  {
    id: 'keep-tool',
    label: 'Keep tool selected after use',
    group: 'Tools',
    keys: [],
    run: (c) => c.changeSettings({ keepTool: !c.settings.value.keepTool }),
    isOn: (c) => c.settings.value.keepTool,
  },
  app('place-image', 'Place image…', 'Tools', ['⇧⌘K']),
  app('actions', 'Actions', 'Tools', ['⌘K', '⌘/']),
  app('find-in-design', 'Find text and layers', 'Tools', ['⌘F']),

  app('toggle-ui', 'Show/Hide UI', 'View', ['⌘\\']),
  app('minimize-ui', 'Minimize UI', 'View', ['⇧⌘\\']),
  {
    id: 'multiplayer-cursors',
    label: 'Multiplayer cursors',
    group: 'View',
    keys: ['⌥⌘\\'],
    run: (c) => c.changeSettings({ showCursors: !c.settings.value.showCursors }),
    isOn: (c) => c.settings.value.showCursors,
  },
  {
    id: 'toggle-comments',
    label: 'Comments',
    group: 'View',
    keys: ['⇧C'],
    run: (c) => c.changeSettings({ showComments: !c.settings.value.showComments }),
    isOn: (c) => c.settings.value.showComments,
  },
  app('memory-usage', 'Memory usage', 'View'),
  app('color-profile', 'Color profile…', 'View'),
  app('toggle-theme', 'Switch theme (dark/light)', 'View'),
  app('preferences', 'Preferences…', 'View'),
  app('shortcuts', 'Keyboard shortcuts', 'View', ['⌃⇧?']),
  {
    id: 'previous-page',
    label: 'Previous page',
    group: 'View',
    keys: ['Page Up'],
    run: (c) => c.stepPage(-1),
    isEnabled: (c) => c.commands.pages().length > 1,
  },
  {
    id: 'next-page',
    label: 'Next page',
    group: 'View',
    keys: ['Page Down'],
    run: (c) => c.stepPage(1),
    isEnabled: (c) => c.commands.pages().length > 1,
  },

  {
    id: 'zoom-in',
    label: 'Zoom in',
    group: 'Zoom',
    keys: ['⌘+'],
    repeats: true,
    run: (c) => c.zoomStep(1),
  },
  {
    id: 'zoom-out',
    label: 'Zoom out',
    group: 'Zoom',
    keys: ['⌘–'],
    repeats: true,
    run: (c) => c.zoomStep(-1),
  },
  { id: 'zoom-100', label: 'Zoom to 100%', group: 'Zoom', keys: ['⌘0'], run: (c) => c.zoomTo(1) },
  { id: 'zoom-fit', label: 'Zoom to fit', group: 'Zoom', keys: ['⇧1'], run: (c) => c.zoomToFit() },
  {
    id: 'zoom-selection',
    label: 'Zoom to selection',
    group: 'Zoom',
    keys: ['⇧2'],
    run: (c) => c.zoomToSelection(),
    isEnabled: hasSelection,
  },
  {
    id: 'zoom-previous-frame',
    label: 'Zoom to previous frame',
    group: 'Zoom',
    keys: ['⇧N'],
    run: (c) => c.stepFrame(-1, true),
  },
  {
    id: 'zoom-next-frame',
    label: 'Zoom to next frame',
    group: 'Zoom',
    keys: ['N'],
    run: (c) => c.stepFrame(1, true),
  },
  {
    id: 'find-previous-frame',
    label: 'Find previous frame',
    group: 'Zoom',
    keys: ['Home'],
    run: (c) => c.stepFrame(-1, false),
  },
  {
    id: 'find-next-frame',
    label: 'Find next frame',
    group: 'Zoom',
    keys: ['End'],
    run: (c) => c.stepFrame(1, false),
  },

  {
    id: 'select-all',
    label: 'Select all',
    group: 'Selection',
    keys: ['⌘A'],
    run: (c) => c.selectAll(),
  },
  {
    id: 'select-children',
    label: 'Select children',
    group: 'Selection',
    keys: ['Enter'],
    run: (c) => c.enterSelection(),
    isEnabled: hasSelection,
  },
  {
    id: 'select-parent',
    label: 'Select parent',
    group: 'Selection',
    keys: ['⇧Enter'],
    run: (c) => c.selectParent(),
    isEnabled: hasSelection,
  },
  {
    id: 'select-next',
    label: 'Select next sibling',
    group: 'Selection',
    keys: ['Tab'],
    repeats: true,
    run: (c) => c.selectSibling(1),
    isEnabled: hasSelection,
  },
  {
    id: 'select-previous',
    label: 'Select previous sibling',
    group: 'Selection',
    keys: ['⇧Tab'],
    repeats: true,
    run: (c) => c.selectSibling(-1),
    isEnabled: hasSelection,
  },
  {
    id: 'select-none',
    label: 'Deselect / exit',
    group: 'Selection',
    keys: ['Esc'],
    run: (c) => c.escape(),
  },

  {
    id: 'undo',
    label: 'Undo',
    group: 'Edit',
    keys: ['⌘Z'],
    repeats: true,
    run: (c) => {
      c.commands.undo();
      c.resumeDrawing();
    },
  },
  {
    id: 'redo',
    label: 'Redo',
    group: 'Edit',
    keys: ['⇧⌘Z'],
    repeats: true,
    run: (c) => {
      c.commands.redo();
      c.resumeDrawing();
    },
  },
  {
    id: 'cut',
    label: 'Cut',
    group: 'Edit',
    keys: ['⌘X'],
    run: (c) => {
      c.commands.copy();
      c.commands.delete();
    },
    isEnabled: hasSelection,
  },
  {
    id: 'copy',
    label: 'Copy',
    group: 'Edit',
    keys: ['⌘C'],
    run: (c) => c.commands.copy(),
    isEnabled: hasSelection,
  },
  {
    id: 'paste',
    label: 'Paste',
    group: 'Edit',
    keys: ['⌘V'],
    repeats: true,
    run: (c) => void c.commands.paste({ view: c.visibleArea() }),
    isEnabled: (c) => c.commands.canPaste,
  },
  {
    id: 'duplicate',
    label: 'Duplicate',
    group: 'Edit',
    keys: ['⌘D'],
    repeats: true,
    run: (c) => void c.commands.duplicate(),
    isEnabled: hasSelection,
  },
  app('copy-as-png', 'Copy as PNG', 'Edit', ['⇧⌘C']),
  app('copy-as-svg', 'Copy as SVG', 'Edit'),
  app('rename', 'Rename', 'Edit', ['⌘R']),
  {
    id: 'delete',
    label: 'Delete',
    group: 'Edit',
    keys: ['⌫'],
    run: (c) => c.commands.delete(),
    isEnabled: hasSelection,
  },

  {
    id: 'group',
    label: 'Group',
    group: 'Arrange',
    keys: ['⌘G'],
    run: (c) => void c.commands.group(),
    isEnabled: hasSelection,
  },
  {
    id: 'ungroup',
    label: 'Ungroup',
    group: 'Arrange',
    keys: ['⌘⌫', '⇧⌘G'],
    run: (c) => c.commands.ungroup(),
    isEnabled: (c) => c.canUngroup(),
  },
  {
    id: 'frame-selection',
    label: 'Frame selection',
    group: 'Arrange',
    keys: ['⌥⌘G'],
    run: (c) => void c.commands.frameSelection(),
    isEnabled: hasSelection,
  },
  order('front', 'bring-to-front', 'Bring to front', ']'),
  order('back', 'send-to-back', 'Send to back', '['),
  order('forward', 'bring-forward', 'Bring forward', '⌘]'),
  order('backward', 'send-backward', 'Send backward', '⌘['),
  {
    id: 'toggle-visible',
    label: 'Show/Hide',
    group: 'Arrange',
    keys: ['⇧⌘H'],
    run: (c) => c.commands.toggleVisible(),
    isEnabled: hasSelection,
  },
  {
    id: 'toggle-locked',
    label: 'Lock/Unlock',
    group: 'Arrange',
    keys: ['⇧⌘L'],
    run: (c) => c.commands.toggleLocked(),
    isEnabled: hasSelection,
  },
  {
    id: 'flip-horizontal',
    label: 'Flip horizontal',
    group: 'Arrange',
    keys: ['⇧H'],
    run: (c) => c.commands.flip(selected(c), 'x'),
    isEnabled: canTurn,
  },
  {
    id: 'flip-vertical',
    label: 'Flip vertical',
    group: 'Arrange',
    keys: ['⇧V'],
    run: (c) => c.commands.flip(selected(c), 'y'),
    isEnabled: canTurn,
  },
  {
    id: 'rotate-90',
    label: 'Rotate 90°',
    group: 'Arrange',
    keys: [],
    run: (c) => c.commands.rotateBy(selected(c), 90),
    isEnabled: canTurn,
  },
  {
    id: 'rotate-clockwise',
    label: 'Rotate 1° clockwise',
    group: 'Arrange',
    keys: ['⌘⌥↑'],
    repeats: true,
    run: (c) => c.commands.rotateBy(selected(c), 1),
    isEnabled: canTurn,
  },
  {
    id: 'rotate-counterclockwise',
    label: 'Rotate 1° counterclockwise',
    group: 'Arrange',
    keys: ['⌘⌥↓'],
    repeats: true,
    run: (c) => c.commands.rotateBy(selected(c), -1),
    isEnabled: canTurn,
  },
  {
    id: 'edit-points',
    label: 'Edit points',
    group: 'Vector',
    keys: [],
    run: (c) => void c.editVector(selected(c)[0]!),
    isEnabled: (c) => {
      const [node, ...others] = c.selectedNodes();
      return others.length === 0 && hasPoints(node) && !node.locked;
    },
  },
  {
    id: 'lock-ratio',
    label: 'Lock aspect ratio',
    group: 'Arrange',
    keys: [],
    run: (c) => c.toggleRatioLock(),
    isEnabled: hasSelection,
  },
  {
    id: 'create-component',
    label: 'Create component',
    group: 'Component',
    keys: ['⌥⌘K'],
    run: (c) => void c.commands.components.create(selected(c)),
    isEnabled: (c) => c.commands.components.canCreate(selected(c)),
  },
  {
    id: 'create-components',
    label: 'Create multiple components',
    group: 'Component',
    keys: [],
    run: (c) => void c.commands.components.createEach(selected(c)),
    isEnabled: (c) => selected(c).length > 1 && c.commands.components.canCreate(selected(c)),
  },
  {
    id: 'combine-variants',
    label: 'Combine as variants',
    group: 'Component',
    keys: [],
    run: (c) => void c.commands.properties.combine(selected(c)),
    isEnabled: (c) => c.commands.properties.canCombine(selected(c)),
  },
  {
    id: 'add-variant',
    label: 'Add variant',
    group: 'Component',
    keys: [],
    run: (c) => void c.commands.properties.addVariant(selected(c)[0]!),
    isEnabled: (c) => {
      const [node, ...others] = c.selectedNodes();
      return others.length === 0 && (node?.type === 'COMPONENT' || node?.type === 'COMPONENT_SET');
    },
  },
  {
    id: 'detach-instance',
    label: 'Detach instance',
    group: 'Component',
    keys: ['⌥⌘B'],
    run: (c) => c.commands.components.detach(selected(c)),
    isEnabled: (c) => c.commands.components.canDetach(selected(c)),
  },
  {
    id: 'go-to-component',
    label: 'Go to main component',
    group: 'Component',
    keys: [],
    run: (c) => c.goToComponent(),
    isEnabled: (c) => c.canGoToComponent(),
  },
  {
    id: 'reset-instance',
    label: 'Reset all changes',
    group: 'Component',
    keys: [],
    run: (c) => c.commands.components.reset(selected(c)),
    isEnabled: (c) => c.commands.components.hasChanges(selected(c)),
  },
  {
    id: 'restore-component',
    label: 'Restore main component',
    group: 'Component',
    keys: [],
    run: (c) => c.restoreComponent(),
    isEnabled: (c) => c.canRestoreComponent(),
  },
  textAlign('LEFT', 'text-left', 'Text align left', '⌥⌘L'),
  textAlign('CENTER', 'text-center', 'Text align center', '⌥⌘T'),
  textAlign('RIGHT', 'text-right', 'Text align right', '⌥⌘R'),
  textAlign('JUSTIFIED', 'text-justify', 'Text justify', '⌥⌘J'),
  verticalAlign('TOP', 'text-top', 'Text align top'),
  verticalAlign('CENTER', 'text-middle', 'Text align middle'),
  verticalAlign('BOTTOM', 'text-bottom', 'Text align bottom'),
  align('left', 'Align left', '⌥A'),
  align('center', 'Align horizontal centers', '⌥H'),
  align('right', 'Align right', '⌥D'),
  align('top', 'Align top', '⌥W'),
  align('middle', 'Align vertical centers', '⌥V'),
  align('bottom', 'Align bottom', '⌥S'),

  app('new-file', 'New design file', 'File'),
  app('export', 'Export…', 'File', ['⇧⌘E']),
  app('save-to-psd', 'Save to PSD', 'File', ['⌘S']),
  app('back-to-files', 'Back to files', 'File'),
];

export function actionById(id: string): EditorAction {
  const action = ACTIONS.find((candidate) => candidate.id === id);
  if (!action) throw new Error(`Unknown action ${id}`);
  return action;
}

/** Mouse and key combinations that are not single actions, for the shortcut sheet only. */
const HINTS: { group: ActionGroup; label: string; keys: string }[] = [
  { group: 'Zoom', label: 'Pan', keys: 'Space + drag' },
  { group: 'Zoom', label: 'Pan canvas', keys: 'Arrow keys (nothing selected)' },
  { group: 'Zoom', label: 'Zoom at the pointer', keys: '⌘ + scroll' },
  { group: 'Selection', label: 'Deep select', keys: '⌘ + click' },
  { group: 'Selection', label: 'Add to or remove from selection', keys: '⇧ + click' },
  { group: 'Selection', label: 'Enter a group', keys: 'Double-click' },
  { group: 'Text', label: 'Edit the selected text', keys: 'Enter' },
  { group: 'Text', label: 'Edit a text and select a word', keys: 'Double-click' },
  { group: 'Text', label: 'Finish editing', keys: 'Esc' },
  { group: 'Vector', label: 'Edit the points of a shape', keys: 'Enter' },
  { group: 'Vector', label: 'Finish the line, then editing', keys: 'Esc' },
  { group: 'Vector', label: 'Move', keys: 'V' },
  { group: 'Vector', label: 'Lasso', keys: 'Q' },
  { group: 'Vector', label: 'Pen', keys: 'P' },
  { group: 'Vector', label: 'Pencil', keys: '⇧P' },
  { group: 'Vector', label: 'Paint bucket', keys: 'B' },
  { group: 'Vector', label: 'Bend', keys: '⌘ + drag' },
  { group: 'Vector', label: 'Add a point', keys: 'Double-click a segment' },
  { group: 'Vector', label: 'Switch between corner and curve', keys: 'Double-click a point' },
  { group: 'Vector', label: 'Move one handle alone', keys: '⌥ + drag' },
  { group: 'Vector', label: 'Delete points', keys: '⌫' },
  { group: 'Vector', label: 'Delete points and close the gap', keys: '⇧⌫' },
  { group: 'Arrange', label: 'Move by 1', keys: 'Arrow keys' },
  { group: 'Arrange', label: 'Move by 10', keys: '⇧ + arrow keys' },
  { group: 'Arrange', label: 'Duplicate while moving', keys: '⌥ + drag' },
  { group: 'Arrange', label: 'Keep proportions, snap angles', keys: '⇧ + drag' },
];

export type ShortcutRow = { id: string; group: ActionGroup; label: string; keys: string };
export const SHORTCUT_REGISTRY: ShortcutRow[] = [
  ...ACTIONS.filter((action) => action.keys.length > 0).map(({ id, group, label, keys }) => ({
    id,
    group,
    label,
    keys: keys[0]!,
  })),
  ...HINTS.map((hint) => ({ id: `hint:${hint.group}:${hint.label}`, ...hint })),
];
