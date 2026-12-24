import { DocumentStore } from '@design-studio/document';
import { describe, expect, it } from 'vitest';
import { difference, TextMirror, type EditedText } from './text-mirror.js';

/** A text field as the browser sees it, and the text in the document that it belongs to. */
function setup(text: string) {
  const store = new DocumentStore(1);
  const id = store.createNode('TEXT', undefined, { characters: text });
  store.transact('create', () => {});
  const selection = { value: { anchor: text.length, focus: text.length } };
  const editing = {
    get text() {
      return store.getProperty<string>(id, 'characters')!;
    },
    selection,
    isComposing: false,
    select: (anchor: number, focus = anchor) => (selection.value = { anchor, focus }),
    replace: (start: number, end: number, value: string, caret = start + value.length) => {
      store.transact('type', () => store.replaceText(id, start, end, value));
      selection.value = { anchor: caret, focus: caret };
    },
    settle: () => {},
  };
  const field = {
    value: '',
    selectionStart: 0,
    selectionEnd: 0,
    selectionDirection: 'forward' as const,
    setSelectionRange(start: number, end: number) {
      field.selectionStart = start;
      field.selectionEnd = end;
    },
  };
  const mirror = new TextMirror(field, editing as unknown as EditedText);
  /** What a browser does before it reports an input event. */
  const change = (start: number, end: number, value: string) => {
    field.value = field.value.slice(0, start) + value + field.value.slice(end);
    field.selectionStart = field.selectionEnd = start + value.length;
    mirror.onInput();
  };
  const type = (value: string) => change(field.selectionStart, field.selectionEnd, value);
  const backspace = (count = 1) => {
    for (let index = 0; index < count; index += 1)
      change(field.selectionStart - 1, field.selectionStart, '');
  };
  const text$ = () => editing.text;
  return { store, id, editing, field, mirror, change, type, backspace, text: text$ };
}

describe('typing through a text field', () => {
  it('writes only the characters that changed', () => {
    expect(difference('abc', 'abXc', 3)).toEqual({ start: 2, end: 2, inserted: 'X' });
    expect(difference('aaa', 'aaaa', 1)).toEqual({ start: 0, end: 0, inserted: 'a' });
    expect(difference('abcd', 'ad', 1)).toEqual({ start: 1, end: 3, inserted: '' });
    expect(difference('viet', 'việt', 4)).toEqual({ start: 2, end: 3, inserted: 'ệ' });
    expect(difference('same', 'same')).toBeUndefined();
  });

  it('takes Vietnamese from tools that erase letters and write them again', () => {
    const { type, backspace, text } = setup('');
    // Telex: "nguowif" becomes "người".
    for (const letter of 'nguo') type(letter);
    backspace(2);
    type('ươ');
    type('i');
    backspace(2);
    type('ời');
    expect(text()).toBe('người');
    // The same in the middle of a text.
    const { change, field, ...middle } = setup('tôi  Nam');
    field.setSelectionRange(4, 4);
    for (const letter of 'Viet') middle.type(letter);
    change(6, 8, 'ệt');
    expect(middle.text()).toBe('tôi Việt Nam');
  });

  it('takes the steps of an input method and leaves the field alone meanwhile', () => {
    const { mirror, change, text, editing, field } = setup('a ');
    mirror.onCompositionStart();
    change(2, 2, 'v');
    change(2, 3, 'vi');
    change(2, 4, 'viê');
    expect(text()).toBe('a viê');
    mirror.pull();
    change(2, 5, 'việt');
    mirror.onCompositionEnd();
    expect(text()).toBe('a việt');
    expect(editing.isComposing).toBe(false);
    expect(field.value).toBe('a việt');
  });

  it('keeps what someone else writes during a composition', () => {
    const { mirror, change, text, store, id, field } = setup('xin ');
    const other = DocumentStore.fromSnapshot(store.snapshot(), 2);
    mirror.onCompositionStart();
    change(4, 4, 'cha');
    other.transact('type', () => other.replaceText(id, 0, 0, '>> '));
    store.importRemote(other.exportUpdates());
    change(4, 7, 'chào');
    expect(text()).toBe('>> xin chào');
    mirror.onCompositionEnd();
    expect(field.value).toBe('>> xin chào');
    expect(field.selectionStart).toBe(11);
  });

  it('shows what changed in the document', () => {
    const { mirror, store, id, field, editing } = setup('one');
    store.transact('type', () => store.replaceText(id, 3, 3, ' two'));
    editing.select(0, 7);
    mirror.pull();
    expect(field).toMatchObject({ value: 'one two', selectionStart: 0, selectionEnd: 7 });
  });
});
