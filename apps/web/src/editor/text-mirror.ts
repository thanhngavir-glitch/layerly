import type { TextEditing } from '@design-studio/editor-engine';

type Field = Pick<
  HTMLTextAreaElement,
  'value' | 'selectionStart' | 'selectionEnd' | 'selectionDirection' | 'setSelectionRange'
>;
/** The part of the editor that the field works on. */
export type EditedText = Pick<TextEditing, 'text' | 'selection' | 'replace' | 'select' | 'settle'> & {
  isComposing: boolean;
};

/**
 * Keeps a text field and a text of the document the same. What the user does arrives as a changed
 * field value, whichever keys, input method or tool made it, so only the difference is written.
 */
export class TextMirror {
  /** What the field contained when it was last compared. */
  private known = '';

  constructor(
    private readonly field: Field,
    private readonly editing: EditedText,
  ) {
    // Also needed for an empty text: until a value was set, React would clear the field again.
    field.value = editing.text;
    this.pull();
  }

  /** Brings the field up to date with the document. */
  pull(): void {
    const { field, editing } = this;
    // Changing the field now would break off what the input method is doing.
    if (editing.isComposing) return;
    const { text } = editing;
    if (field.value !== text) field.value = text;
    this.known = text;
    const { anchor, focus } = editing.selection.value;
    const [start, end] = [Math.min(anchor, focus), Math.max(anchor, focus)];
    if (field.selectionStart === start && field.selectionEnd === end) return;
    field.setSelectionRange(start, end, focus < anchor ? 'backward' : 'forward');
  }

  /** Takes over a selection that was made with the keyboard. */
  readSelection(): void {
    const { field, editing } = this;
    if (editing.isComposing || field.value !== this.known || editing.text !== this.known) return;
    const { selectionStart: start, selectionEnd: end } = field;
    if (field.selectionDirection === 'backward') editing.select(end, start);
    else editing.select(start, end);
  }

  readonly onInput = (): void => {
    const { field, editing } = this;
    const { value } = field;
    const change = difference(this.known, value, field.selectionEnd);
    if (!change) return;
    // Someone else may have written during a composition, when the field was left alone.
    const [start, end] = this.inDocument(change.start, change.end);
    const before = this.known;
    this.known = value;
    const caret = start + change.inserted.length;
    const behind = change.start + change.inserted.length - field.selectionEnd;
    editing.replace(start, end, change.inserted, Math.max(0, caret - behind));
    if (!editing.isComposing && before !== value) this.pull();
  };

  readonly onCompositionStart = (): void => {
    this.editing.isComposing = true;
  };

  readonly onCompositionEnd = (): void => {
    this.onInput();
    this.editing.isComposing = false;
    this.pull();
  };

  /** Translates a stretch of the field to the document, which may contain text of others by now. */
  private inDocument(start: number, end: number): [number, number] {
    const { text } = this.editing;
    if (text === this.known) return [start, end];
    const others = difference(this.known, text, undefined)!;
    const shift = others.inserted.length - (others.end - others.start);
    const move = (at: number) => (at >= others.end ? at + shift : Math.min(at, others.start));
    return [move(start), Math.max(move(start), move(end))];
  }
}

/** The one stretch in which two texts differ. `caret` is where the change ends in the new text. */
export function difference(
  before: string,
  after: string,
  caret = after.length,
): { start: number; end: number; inserted: string } | undefined {
  if (before === after) return undefined;
  const tail = after.length - caret;
  // Text behind the caret stays the same, which tells apart equal letters next to each other.
  let suffix = 0;
  const longest = Math.min(before.length, after.length);
  if (tail <= before.length && before.endsWith(after.slice(caret))) suffix = tail;
  let start = 0;
  while (start < longest - suffix && before[start] === after[start]) start += 1;
  while (suffix < longest - start && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix += 1;
  return {
    start,
    end: before.length - suffix,
    inserted: after.slice(start, after.length - suffix),
  };
}
