import { hasMarkedText, unmarkText } from '../../ui/marked-text.js';
import { showToast } from '../../ui/Toast.js';
import { copyEffect } from '../psd-effects/effect-menu.js';
import type { PageEffects } from '../psd-effects/page-effects.js';
import type { PsdViewer } from './viewer.js';

const TYPING = 'input, textarea, select, [contenteditable=true]';
const CONTROLS = 'button, a, [role=tree], [role=dialog], [role=menu]';
const PAN_STEP = 40;
const MOVE_STEP = 1;
const LARGE_MOVE_STEP = 10;

/** What the keys do that is not about layers. */
export type CommentKeys = {
  /** Takes the comment tool, for those who may. */
  start: () => void;
  togglePins: () => void;
  /** Puts away what is open, or else the tool. Returns false when there was nothing. */
  stepBack: () => boolean;
};

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const run = (action: () => void) => {
  action();
  return true;
};

/** What the keys do with effects. Returns false for those that are about something else. */
function pressForEffects(effects: PageEffects, event: KeyboardEvent): boolean {
  const { key, code, shiftKey: shift, altKey: alt } = event;
  const mod = event.metaKey || event.ctrlKey;
  const { store, playback } = effects;
  const isPlain = !mod && !alt;
  if (isPlain && (key === 'p' || key === 'P') && store.effects.value?.length)
    return run(() => {
      if (!shift) playback.toggle();
      else if (playback.isOn.value) effects.restart();
    });
  const { selected } = store;
  if (!selected) return false;
  if (isPlain && shift && code === 'Digit2') return run(() => effects.zoomTo(selected));
  if (!effects.mayEdit()) return false;
  if (mod && !shift && key === 'd') return run(() => copyEffect(effects, selected));
  if (mod && shift && code === 'KeyH') return run(() => effects.toggleHidden(selected));
  // The place of the key counts, because some keyboards need others to write these characters.
  const side = ({ BracketLeft: 'below', BracketRight: 'above' } as const)[code];
  if (side && !shift && !alt)
    return run(() => {
      if (mod) void effects.step(selected, side);
      else if (side === 'above') effects.toFront(selected);
      else effects.toBack(selected);
    });
  if (!isPlain) return false;
  if (key === 'Delete' || key === 'Backspace') return run(() => store.remove(selected.id));
  const [x, y] = ARROWS[key] ?? [];
  if (x === undefined || y === undefined) return false;
  const step = shift ? LARGE_MOVE_STEP : MOVE_STEP;
  return run(() => effects.nudge(selected, x * step, y * step));
}

/** The same keys as in the editor, for what one can do here. Returns whether it was one. */
function press(
  viewer: PsdViewer,
  copyWords: () => boolean,
  comments: CommentKeys,
  effects: PageEffects | undefined,
  event: KeyboardEvent,
): boolean {
  if (effects && pressForEffects(effects, event)) return true;
  const { key, code, shiftKey: shift, altKey: alt } = event;
  const mod = event.metaKey || event.ctrlKey;
  const steps = effects?.steps ?? viewer.arrangement;
  if (mod) {
    if (key === '=' || key === '+') return run(() => viewer.zoomStep(1));
    if (key === '-') return run(() => viewer.zoomStep(-1));
    if (key === '0') return run(() => viewer.zoomTo(1));
    // The browser copies what is marked on the page.
    if (key.toLowerCase() === 'c' && !shift && !alt) return !hasMarkedText() && copyWords();
    if (key === 'a') return run(() => viewer.selectAll());
    if (key.toLowerCase() === 'z') return run(() => (shift ? steps.redo() : steps.undo()));
    if (key === 'y' && event.ctrlKey) return run(() => steps.redo());
    if (shift && code === 'KeyH') {
      const ids = [...viewer.selection.value.ids];
      return ids.length > 0 && run(() => viewer.toggleVisible(ids));
    }
    return false;
  }
  if (alt) return false;
  if (shift && code === 'Digit1') return run(() => viewer.fit());
  if (shift && code === 'Digit2') return run(() => viewer.zoomToSelection());
  if (shift && key === 'Enter') return run(() => viewer.selectParent());
  if (key === 'Escape')
    return run(() => {
      if (effects?.cancelDrag() || effects?.stopPicking()) return;
      if (viewer.arrangement.isDragging) viewer.arrangement.cancelDrag();
      else if (!comments.stepBack()) {
        viewer.clear();
        effects?.select(undefined);
      }
    });
  if (key === 'c' || key === 'C') return run(shift ? comments.togglePins : comments.start);
  if (key === 'v' || key === 'V') return run(() => viewer.tool.publish('select'));
  if (key === 'h' || key === 'H') return run(() => viewer.tool.publish('hand'));
  const arrow = ARROWS[key];
  if (!arrow) return false;
  const [x, y] = arrow;
  if (viewer.selection.value.ids.size === 0)
    return run(() => viewer.camera.pan(x * PAN_STEP, y * PAN_STEP));
  const step = shift ? LARGE_MOVE_STEP : MOVE_STEP;
  if (!viewer.nudge(x * step, y * step) && !event.repeat)
    showToast('What is selected is locked in the file. Change X or Y to move it anyway.');
  return true;
}

export function listenToKeys(
  viewer: PsdViewer,
  /** Returns false when no text is selected. */
  copyWords: () => boolean,
  holdSpace: (isHeld: boolean) => void,
  comments: () => CommentKeys,
  effects: () => PageEffects | undefined,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : document.body;
    if (event.defaultPrevented || event.isComposing || target.closest(TYPING)) return;
    const isPlain = !event.metaKey && !event.ctrlKey;
    if (isPlain && target.closest(CONTROLS) && !/^[a-z[\]]$|^Escape$|^Digit/i.test(event.key))
      return;
    if (event.key === ' ') {
      event.preventDefault();
      holdSpace(true);
      return;
    }
    if (press(viewer, copyWords, comments(), effects(), event)) event.preventDefault();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === ' ') holdSpace(false);
  };
  const release = () => holdSpace(false);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', release);
  // Now copying is about what was selected last.
  const stopWatching = viewer.selection.subscribe(unmarkText);
  return () => {
    stopWatching();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', release);
  };
}
