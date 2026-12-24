import { matchesKeys, type TextEditing } from '@design-studio/editor-engine';
import { useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import type { EditorSession } from './session.js';
import { TextMirror } from './text-mirror.js';

const BLINK_MS = 530;
/** Editor shortcuts that also work while typing. All other keys belong to the text. */
const SHORTCUTS = [
  ...['⌘Z', '⇧⌘Z', '⌘+', '⌘–', '⌘0', '⌘\\', '⌘K', '⌘/'],
  ...['⌥⌘L', '⌥⌘T', '⌥⌘R', '⌥⌘J'],
];

/**
 * An invisible text field at the caret. It receives the keys, so input methods, dead keys and tools
 * that correct what was typed work as in any other field, and its changes go to the document.
 */
export function TextInput({ session, editing }: { session: EditorSession; editing: TextEditing }) {
  const { controller } = session;
  const field = useRef<HTMLTextAreaElement>(null);
  const [, place] = useReducer((count: number) => count + 1, 0);

  useLayoutEffect(() => {
    const element = field.current!;
    const mirror = new TextMirror(element, editing);
    session.textField = element;
    editing.focus = () => element.focus({ preventScroll: true });
    element.focus({ preventScroll: true });
    const update = () => {
      mirror.pull();
      place();
    };
    const onSelect = () => document.activeElement === element && mirror.readSelection();
    const cleanups = [
      editing.selection.subscribe(update),
      controller.revision.subscribe(update),
      controller.camera.subscribe(place),
    ];
    document.addEventListener('selectionchange', onSelect);
    // Firefox reports changes inside a field on the field itself.
    element.addEventListener('selectionchange', onSelect);
    element.addEventListener('select', onSelect);
    element.addEventListener('keyup', onSelect);
    element.addEventListener('input', mirror.onInput);
    element.addEventListener('compositionstart', mirror.onCompositionStart);
    element.addEventListener('compositionend', mirror.onCompositionEnd);
    update();
    return () => {
      for (const stop of cleanups) stop();
      document.removeEventListener('selectionchange', onSelect);
      if (session.textField === element) session.textField = undefined;
      // Without this, shortcuts would go nowhere once the field is gone.
      if (document.activeElement === element) session.canvas?.focus({ preventScroll: true });
    };
  }, [session, editing]);

  useEffect(() => {
    const timer = setInterval(() => {
      const isActive = document.activeElement === field.current;
      editing.isCaretVisible = isActive && !editing.isCaretVisible;
      controller.invalidate();
    }, BLINK_MS);
    return () => clearInterval(timer);
  }, [controller, editing]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    const { nativeEvent } = event;
    if (nativeEvent.isComposing || event.key === 'Process') return;
    const { mac } = session;
    const { keyboardLayout: layout } = controller.settings.value;
    const line = { ArrowUp: -1, ArrowDown: 1 }[event.key] as -1 | 1 | undefined;
    const mod = mac ? event.metaKey : event.ctrlKey;
    const edge =
      event.key === 'Home' || (mac && mod && event.key === 'ArrowLeft')
        ? 'start'
        : event.key === 'End' || (mac && mod && event.key === 'ArrowRight')
          ? 'end'
          : undefined;
    if (event.key === 'Escape' || (event.key === 'Enter' && mod)) controller.escape();
    else if (event.key === 'Tab') editing.replace(editing.range.start, editing.range.end, '\t');
    else if (line && mod) editing.moveToEdge(line < 0 ? 'start' : 'end', event.shiftKey, true);
    else if (line && !event.altKey) editing.moveToLine(line, event.shiftKey);
    else if (edge) editing.moveToEdge(edge, event.shiftKey, !mac && mod);
    else if (SHORTCUTS.some((keys) => matchesKeys(keys, nativeEvent, { mac, layout })))
      controller.keyDown(nativeEvent);
    else return;
    event.preventDefault();
  };
  const caret = editing.caretOnScreen();
  return (
    <textarea
      ref={field}
      className="text-input"
      aria-label="Text content"
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      style={caret && { left: caret.x, top: caret.y, height: caret.height }}
      onKeyDown={onKeyDown}
    />
  );
}
