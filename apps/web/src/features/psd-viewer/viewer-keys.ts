import { showToast } from '../../ui/Toast.js';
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

/** The same keys as in the editor, for what one can do here. Returns whether it was one. */
function press(viewer: PsdViewer, comments: CommentKeys, event: KeyboardEvent): boolean {
  const { key, code, shiftKey: shift, altKey: alt } = event;
  const mod = event.metaKey || event.ctrlKey;
  const run = (action: () => void) => {
    action();
    return true;
  };
  if (mod) {
    if (key === '=' || key === '+') return run(() => viewer.zoomStep(1));
    if (key === '-') return run(() => viewer.zoomStep(-1));
    if (key === '0') return run(() => viewer.zoomTo(1));
    if (key === 'a') return run(() => viewer.selectAll());
    if (key.toLowerCase() === 'z')
      return run(() => (shift ? viewer.arrangement.redo() : viewer.arrangement.undo()));
    if (key === 'y' && event.ctrlKey) return run(() => viewer.arrangement.redo());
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
      if (viewer.arrangement.isDragging) viewer.arrangement.cancelDrag();
      else if (!comments.stepBack()) viewer.clear();
    });
  if (key === 'c' || key === 'C') return run(shift ? comments.togglePins : comments.start);
  if (key === 'v' || key === 'V') return run(() => viewer.tool.publish('select'));
  if (key === 'h' || key === 'H') return run(() => viewer.tool.publish('hand'));
  const arrows: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const arrow = arrows[key];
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
  holdSpace: (isHeld: boolean) => void,
  comments: () => CommentKeys,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : document.body;
    if (event.defaultPrevented || event.isComposing || target.closest(TYPING)) return;
    const isPlain = !event.metaKey && !event.ctrlKey;
    if (isPlain && target.closest(CONTROLS) && !/^[a-z]$|^Escape$|^Digit/i.test(event.key)) return;
    if (event.key === ' ') {
      event.preventDefault();
      holdSpace(true);
      return;
    }
    if (press(viewer, comments(), event)) event.preventDefault();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === ' ') holdSpace(false);
  };
  const release = () => holdSpace(false);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', release);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', release);
  };
}
