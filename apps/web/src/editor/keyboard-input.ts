import { matchesKeys } from '@design-studio/editor-engine';
import { hasMarkedText, unmarkText } from '../ui/marked-text.js';
import { pasteInto } from './system-clipboard.js';
import type { EditorSession } from './session.js';

const PASTE_WAIT_MS = 60;
/** A checkbox keeps the focus after a click but takes no text, so ⌘Z still belongs to the editor. */
const TYPING = 'input:not([type=checkbox]), textarea, select, [contenteditable=true]';
/** A dialog that covers everything else, whichever part of the app has opened it. */
const MODAL = '[aria-modal=true]';
const CONTROLS = 'button, a, [type=checkbox], [role=slider], [role=tree]';
/** Keys that move through or press a control when it has the focus. */
const CONTROL_KEYS = new Set([
  ' ',
  'Enter',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);

/** Sends keys to the editor, except when they are meant for a field, a control or a dialog. */
export function listenToKeyboard(session: EditorSession): () => void {
  const { controller } = session;
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : document.body;
    if (isSaving(event)) return saveToPsd(event);
    if (event.defaultPrevented || event.isComposing || !session.isLoaded.value) return;
    if (target.closest(TYPING)) return;
    // The browser copies what is marked on the page, like a part of a comment.
    if (isCopying(event) && hasMarkedText()) return;
    const hasModifier = event.metaKey || event.ctrlKey || event.altKey;
    if (!hasModifier && CONTROL_KEYS.has(event.key) && target.closest(CONTROLS)) return;
    if (session.textField) {
      // The focus was left in a panel; what is typed now belongs to the text again.
      session.textField.focus({ preventScroll: true });
      if (event.key === 'Escape') controller.escape();
      return;
    }
    if (event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) controller.holdSpace(true);
      return;
    }
    if (event.key === 'Escape' && session.layout.value.dialog) {
      session.changeLayout({ dialog: undefined });
      return;
    }
    if (event.key === 'Escape' && session.comments.opened.value) {
      session.comments.close();
      return;
    }
    if (isPasting(event)) return waitForPaste(event);
    if (controller.keyDown(event)) event.preventDefault();
  };
  /** Works everywhere, because browsers would save the page instead. */
  const isSaving = (event: KeyboardEvent) => {
    const { keyboardLayout: layout } = controller.settings.value;
    return Boolean(session.psd.state.value) && matchesKeys('⌘S', event, { mac: session.mac, layout });
  };
  const saveToPsd = (event: KeyboardEvent) => {
    event.preventDefault();
    if (event.repeat || controller.gesture || session.layout.value.dialog) return;
    // A field keeps what was typed when it loses the focus.
    const { activeElement } = document;
    if (activeElement?.closest(TYPING) && activeElement !== session.textField)
      (activeElement as HTMLElement).blur();
    void session.psd.save();
  };
  /**
   * The search of the browser cannot look into the canvas. This comes before all fields, because
   * some of them keep their keys to themselves.
   */
  const onFindKey = (event: KeyboardEvent) => {
    if (!controller.matches('⌘F', event)) return;
    event.preventDefault();
    event.stopPropagation();
    const { dialog } = session.layout.value;
    const isCovered =
      (dialog !== undefined && dialog !== 'shortcuts') || document.querySelector(MODAL) !== null;
    if (!event.repeat && !isCovered && session.isLoaded.value) controller.host['find-in-design']?.();
  };
  const isCopying = (event: KeyboardEvent) => {
    const { keyboardLayout: layout } = controller.settings.value;
    return matchesKeys('⌘C', event, { mac: session.mac, layout });
  };
  const isPasting = (event: KeyboardEvent) => {
    const { keyboardLayout: layout } = controller.settings.value;
    return !controller.gesture && matchesKeys('⌘V', event, { mac: session.mac, layout });
  };

  // Only a paste event may read what other programs copied. Browsers that do not send one for a
  // canvas still paste layers.
  let pasteTimer: ReturnType<typeof setTimeout> | undefined;
  const waitForPaste = (event: KeyboardEvent) => {
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(() => controller.keyDown(event), PASTE_WAIT_MS);
  };
  const isElsewhere = ({ target }: Event) =>
    !session.isLoaded.value ||
    Boolean(session.layout.value.dialog) ||
    (target instanceof Element && target.closest(TYPING) !== null);
  const onPaste = (event: ClipboardEvent) => {
    if (isElsewhere(event)) return;
    event.preventDefault();
    clearTimeout(pasteTimer);
    pasteInto(session, event.clipboardData);
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === ' ') controller.holdSpace(false);
  };
  const release = () => controller.holdSpace(false);
  window.addEventListener('keydown', onFindKey, true);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', release);
  document.addEventListener('paste', onPaste);
  // Now copying is about what was selected last.
  const stopWatching = controller.selection.subscribe(unmarkText);
  return () => {
    stopWatching();
    window.removeEventListener('keydown', onFindKey, true);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', release);
    document.removeEventListener('paste', onPaste);
    clearTimeout(pasteTimer);
  };
}
