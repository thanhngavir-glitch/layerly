import { DocumentStore } from '@design-studio/document';
import type { TextBlock, TextShaper } from '@design-studio/renderer-api';
import { describe, expect, it, vi } from 'vitest';
import { EditorController } from './controller.js';

const [WIDTH, HEIGHT] = [10, 20];
/** Every character is as large as every other one, and only a new line starts a line. */
const shaper: TextShaper = {
  measure: ({ text, box, wraps }) => ({
    width: wraps ? box.width : Math.max(1, ...text.split('\n').map((line) => line.length * WIDTH)),
    height: text.split('\n').length * HEIGHT,
  }),
  lines: ({ text }) => {
    let start = 0;
    return text.split('\n').map((line, index) => {
      const found = { start, end: start + line.length, top: index * HEIGHT, bottom: (index + 1) * HEIGHT };
      start += line.length + 1;
      return found;
    });
  },
  caret: (block, index) => {
    const line = shaper.lines(block).filter(({ start }) => start <= index).at(-1)!;
    return { x: (index - line.start) * WIDTH, top: line.top, bottom: line.bottom };
  },
  selection: () => [],
  indexAt: (block: TextBlock, { x, y }) => {
    const lines = shaper.lines(block);
    const line = lines[Math.max(0, Math.min(lines.length - 1, Math.floor(y / HEIGHT)))]!;
    return Math.max(line.start, Math.min(line.end, line.start + Math.round(x / WIDTH)));
  },
  glyphs: () => [],
  ink: () => undefined,
  isReady: () => true,
  prepare: async () => {},
  missingFonts: () => [],
};

function editor(store = new DocumentStore(1)) {
  if (store.getNodeIds().length === 0)
    store.transact('page', () => store.createNode('PAGE', undefined, { name: 'Page 1' }));
  const controller = new EditorController(store, { mac: true });
  controller.resizeView({ width: 1000, height: 800 });
  controller.setTextShaper(shaper);
  const click = (x: number, y: number, more = {}) => {
    controller.pointerDown({ x, y, clicks: 1, ...more });
    controller.pointerUp({ x, y, clicks: 1, ...more });
  };
  const drag = (from: [number, number], to: [number, number]) => {
    controller.pointerDown({ x: from[0], y: from[1], clicks: 1 });
    controller.pointerMove({ x: to[0], y: to[1] });
    controller.pointerUp({ x: to[0], y: to[1] });
  };
  /** Types at the caret, the way the text field reports it. */
  const type = (value: string) => {
    for (const character of value) {
      const editing = controller.textEditing!;
      const { start, end } = editing.range;
      editing.replace(start, end, character);
    }
  };
  const text = () => {
    controller.refresh();
    const id = controller.scene.topLevel().at(-1);
    return id ? controller.scene.getNode(id) : undefined;
  };
  return { controller, store, click, drag, type, text };
}

describe('the text tool', () => {
  it('starts a text that grows with what is typed and is named after it', () => {
    const { controller, click, type, text } = editor();
    controller.setTool('text');
    click(100, 100);
    expect(controller.activeTool).toBe('move');
    type('Xin chào');
    expect(text()!.properties).toMatchObject({
      characters: 'Xin chào',
      textAutoResize: 'WIDTH_AND_HEIGHT',
      bounds: { x: 100, width: 80, height: 20 },
    });
    controller.escape();
    expect(controller.mode).toBeUndefined();
    expect(text()!.name).toBe('Xin chào');
    controller.commands.undo();
    expect(text()).toBeUndefined();
  });

  it('draws a box of a fixed size', () => {
    const { controller, drag, type, text } = editor();
    controller.setTool('text');
    drag([100, 100], [300, 180]);
    type('ab');
    expect(text()!.properties).toMatchObject({
      textAutoResize: 'NONE',
      bounds: { x: 100, y: 100, width: 200, height: 80 },
    });
  });

  it('leaves nothing behind when nothing was typed', () => {
    const { controller, click, type, text } = editor();
    controller.setTool('text');
    click(100, 100);
    expect(text()).toBeDefined();
    click(500, 500);
    expect(text()).toBeUndefined();
    controller.setTool('text');
    click(100, 100);
    type('a');
    controller.textEditing!.replace(0, 1, '');
    controller.escape();
    expect(text()).toBeUndefined();
  });

  it('writes into a text that is already there', () => {
    const { controller, click, type } = editor();
    controller.setTool('text');
    click(100, 100);
    type('abcd');
    controller.escape();
    controller.setTool('text');
    click(121, 100);
    expect(controller.textEditing!.selection.value).toEqual({ anchor: 2, focus: 2 });
    expect(controller.scene.topLevel()).toHaveLength(1);
  });
});

describe('editing a text', () => {
  function opened(characters: string) {
    const all = editor();
    const id = all.controller.commands.create('TEXT', { x: 100, y: 100, width: 50, height: 20 }, undefined, {
      characters,
      textAutoResize: 'WIDTH_AND_HEIGHT',
    });
    return { ...all, id };
  }

  it('opens with Enter or a double click and closes with Escape', () => {
    const { controller, click, id } = opened('Xin chào bạn');
    expect(controller.keyDown({ key: 'Enter' })).toBe(true);
    expect(controller.textEditing!.range).toEqual({ start: 0, end: 12 });
    controller.keyDown({ key: 'Escape' });
    expect(controller.selection.value.nodeIds).toEqual([id]);
    click(150, 110);
    click(150, 110, { clicks: 2 });
    expect(controller.textEditing!.range).toEqual({ start: 4, end: 8 });
  });

  it('selects by dragging, word by word after a double click', () => {
    const { controller, drag } = opened('one two three');
    controller.editText(controller.selection.value.nodeIds[0]!);
    drag([100, 110], [130, 110]);
    expect(controller.textEditing!.range).toEqual({ start: 0, end: 3 });
    controller.pointerDown({ x: 150, y: 110, clicks: 2 });
    controller.pointerMove({ x: 195, y: 110 });
    controller.pointerUp({ x: 195, y: 110 });
    expect(controller.textEditing!.range).toEqual({ start: 4, end: 13 });
  });

  it('keeps the column when moving through a shorter line', () => {
    const { controller, id } = opened('abcdef\ngh\nijklmn');
    controller.editText(id);
    const editing = controller.textEditing!;
    editing.select(5);
    editing.moveToLine(1, false);
    expect(editing.selection.value.focus).toBe(9);
    editing.moveToLine(1, false);
    expect(editing.selection.value.focus).toBe(15);
    editing.moveToEdge('start', true);
    expect(editing.range).toEqual({ start: 10, end: 15 });
  });

  it('takes typing back in pieces that belong together', () => {
    vi.useFakeTimers();
    const { controller, type, id } = opened('');
    controller.editText(id);
    type('one');
    vi.advanceTimersByTime(1000);
    type(' two');
    controller.commands.undo();
    expect(controller.textEditing!.text).toBe('one');
    expect(controller.textEditing!.range).toEqual({ start: 3, end: 3 });
    controller.commands.undo();
    expect(controller.textEditing!.text).toBe('');
    vi.useRealTimers();
  });

  it('keeps the caret in place while someone else types in the same text', () => {
    const { controller, store, type, id } = opened('Hello');
    const other = DocumentStore.fromSnapshot(store.snapshot(), 2);
    controller.editText(id);
    controller.textEditing!.select(5);
    other.transact('type', () => other.replaceText(id, 0, 0, 'Oh, '));
    store.importRemote(other.exportUpdates());
    expect(controller.textEditing!.selection.value.focus).toBe(9);
    type('!');
    other.transact('type', () => other.replaceText(id, 4, 9, 'Bye'));
    store.importRemote(other.exportUpdates());
    other.importRemote(store.exportUpdates());
    // Both wrote at the same place, so either may come first, but it is the same for both.
    expect(['Oh, Bye!', 'Oh, !Bye']).toContain(controller.textEditing!.text);
    expect(other.getNode(id)!.properties.characters).toBe(controller.textEditing!.text);
    controller.refresh();
    expect(controller.scene.getNode(id)!.box.width).toBe(80);
  });

  it('stops when the text is deleted', () => {
    const { controller, store, id } = opened('Hello');
    controller.editText(id);
    store.transact('delete', () => store.deleteNode(id));
    controller.refresh();
    expect(controller.mode).toBeUndefined();
  });
});

describe('the look of a text', () => {
  function texts() {
    const all = editor();
    const id = all.controller.commands.create('TEXT', { x: 100, y: 100, width: 50, height: 20 }, undefined, {
      characters: 'abcdef',
      textAutoResize: 'WIDTH_AND_HEIGHT',
    });
    const read = () => all.controller.scene.getNode(id)!.properties;
    return { ...all, id, read };
  }

  it('changes a part, and the whole text forgets the parts', () => {
    const { controller, id, read } = texts();
    controller.commands.styleText([id], { fontWeight: 700 }, { start: 1, end: 3 });
    expect(read().styledRanges).toEqual([{ start: 1, end: 3, style: { fontWeight: 700 } }]);
    controller.commands.styleText([id], { fontWeight: 500 });
    expect(read()).toMatchObject({ styledRanges: [], textStyle: { fontWeight: 500, fontSize: 16 } });
    controller.commands.undo();
    expect(read().styledRanges).toHaveLength(1);
  });

  it('grows from the middle when centred and from the right when aligned there', () => {
    const { controller, id, read } = texts();
    expect(read().bounds).toMatchObject({ x: 100, width: 60 });
    controller.keyDown({ key: 't', code: 'KeyT', metaKey: true, altKey: true });
    controller.commands.typeText(id, 6, 6, 'gh');
    expect(read().bounds).toMatchObject({ x: 90, width: 80 });
    controller.commands.setTextLayout([id], { textAlign: 'RIGHT' });
    controller.commands.typeText(id, 0, 2, '');
    expect(read().bounds).toMatchObject({ x: 110, width: 60 });
  });

  it('stops growing in the direction that it is resized in', () => {
    const { controller, id, read } = texts();
    controller.commands.setSize([id], { width: 200 });
    expect(read()).toMatchObject({ textAutoResize: 'HEIGHT', bounds: { width: 200, height: 20 } });
    controller.commands.setSize([id], { height: 90 });
    expect(read()).toMatchObject({ textAutoResize: 'NONE', bounds: { width: 200, height: 90 } });
  });
});
