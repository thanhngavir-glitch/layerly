import { describe, expect, it } from 'vitest';
import { DocumentStore, type NodeProperties, type NodeType } from '@design-studio/document';
import { expandNode, type RenderNode } from '@design-studio/renderer-api';
import { EditorController } from './controller.js';

const solid = (r = 0, g = 0, b = 0): NodeProperties['fills'] => [
  { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL', stops: [] },
];
const RED = solid(1);
const BLUE = solid(0, 0, 1);

function open(store: DocumentStore, clipboard = memoryClipboard()) {
  const controller = new EditorController(store, { mac: true, clipboard });
  controller.resizeView({ width: 1000, height: 800 });
  const { scene, commands } = controller;
  const add = (type: NodeType, x: number, y: number, width: number, height: number, parent?: string) =>
    commands.create(type, { x, y, width, height }, parent);
  const node = (id: string) => {
    controller.refresh();
    return scene.getNode(id)!;
  };
  /** Everything painted on the page, without the ids, which differ between a copy and its original. */
  const picture = (ids?: string[]) => {
    controller.refresh();
    const nodes = ids ? scene.cutOut(ids)!.nodes : scene.getRenderTree().flatMap((item) => expandNode(item));
    return nodes.map((item: RenderNode) => rounded({ ...item, id: '' }));
  };
  return {
    store,
    controller,
    scene,
    commands,
    components: commands.components,
    add,
    node,
    picture,
    page: controller.pageId!,
    selected: () => controller.selection.value.nodeIds,
    select: (...ids: string[]) => controller.selection.set(ids),
    children: (id: string | null) => store.getChildren(id ?? undefined),
    texts: () => {
      controller.refresh();
      return scene.getRenderTree().flatMap((item) => expandNode(item).flatMap(({ text }) => text?.text ?? []));
    },
    steps: (run: () => void) => {
      // One undo takes everything back, and one redo repeats it.
      const before = JSON.stringify(picture());
      run();
      const after = JSON.stringify(picture());
      expect(commands.undo()).toBe(true);
      expect(JSON.stringify(picture())).toBe(before);
      expect(commands.redo()).toBe(true);
      expect(JSON.stringify(picture())).toBe(after);
    },
  };
}
const rounded = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (_, part: unknown) => (typeof part === 'number' ? Math.round(part * 1e6) / 1e6 : part)));

function memoryClipboard() {
  let content: string | undefined;
  return {
    read: () => (content ? JSON.parse(content) : undefined),
    write: (next: unknown) => void (content = JSON.stringify(next)),
  };
}
function workspace(clipboard = memoryClipboard()) {
  const store = new DocumentStore();
  store.transact('page', () => store.createNode('PAGE', undefined, { name: 'Page 1' }));
  store.undo.clear();
  return open(store, clipboard);
}
type Workspace = ReturnType<typeof workspace>;

/** A button at 100, 100 with a plate that covers it and a text in the middle. */
function button(w: Workspace, name = 'Button') {
  const root = w.add('FRAME', 100, 100, 200, 60);
  w.commands.rename(root, name);
  const plate = w.add('RECTANGLE', 0, 0, 200, 60, root);
  const label = w.add('TEXT', 50, 20, 100, 20, root);
  w.commands.edit([label], () => ({ name: 'Label', characters: 'Play' }));
  w.components.create([root]);
  return { root, plate, label };
}

describe('making a component', () => {
  it('turns a frame into one where it stands', () => {
    const w = workspace();
    const frame = w.add('FRAME', 100, 100, 200, 60);
    w.add('RECTANGLE', 0, 0, 200, 60, frame);
    w.steps(() => {
      expect(w.components.create([frame])).toBe(frame);
      expect(w.selected()).toEqual([frame]);
    });
    expect(w.node(frame)).toMatchObject({ type: 'COMPONENT' });
    expect(w.node(frame).properties.componentKey).toBeTruthy();
  });

  it('puts one around several layers in one step', () => {
    const w = workspace();
    const ids = [w.add('RECTANGLE', 10, 10, 50, 50), w.add('ELLIPSE', 100, 40, 50, 60)];
    let id = '';
    w.steps(() => void (id = w.components.create(ids)!));
    expect(w.node(id)).toMatchObject({ type: 'COMPONENT', properties: { bounds: { x: 10, y: 10, width: 140, height: 90 }, fills: [] } });
    expect(w.children(id)).toEqual(ids);
  });

  it('takes the place of a plain group and its name', () => {
    const w = workspace();
    const ids = [w.add('RECTANGLE', 10, 10, 50, 50), w.add('ELLIPSE', 100, 40, 50, 60)];
    const group = w.commands.group(ids)!;
    w.commands.rename(group, 'Coin');
    const id = w.components.create([group])!;
    expect(w.node(id)).toMatchObject({ name: 'Coin', type: 'COMPONENT' });
    expect(w.children(id)).toEqual(ids);
  });

  it('makes one of each layer', () => {
    const w = workspace();
    const ids = [w.add('FRAME', 0, 0, 50, 50), w.add('ELLIPSE', 100, 0, 50, 50)];
    w.steps(() => expect(w.components.createEach(ids)).toHaveLength(2));
    expect(w.children(w.page).map((id) => w.store.typeOf(id))).toEqual(['COMPONENT', 'COMPONENT']);
  });

  it('keeps layers where they belong when an instance gets another size', () => {
    const w = workspace();
    const { plate, label } = button(w);
    expect(w.node(plate).properties.constraints).toEqual({ horizontal: 'STRETCH', vertical: 'STRETCH' });
    expect(w.node(label).properties.constraints).toEqual({ horizontal: 'CENTER', vertical: 'CENTER' });
  });

  it('inside of another component leaves an instance and puts the new one beside', () => {
    const w = workspace();
    const { root } = button(w);
    const icon = w.add('FRAME', 5, 5, 20, 20, root);
    const before = w.picture([root]);
    w.steps(() => void w.components.create([icon]));
    expect(w.store.parentOf(icon)).toBe(w.page);
    expect(w.children(root).map((id) => w.store.typeOf(id))).toEqual(['RECTANGLE', 'TEXT', 'INSTANCE']);
    expect(w.picture([root])).toEqual(before);
    expect(w.node(icon).bounds.x).toBeGreaterThan(300);
  });

  it('is not possible with sections, components or layers of an instance', () => {
    const w = workspace();
    const { root, plate } = button(w);
    const id = w.components.placeAt(root, { x: 500, y: 500 })!;
    expect(w.components.canCreate([root])).toBe(false);
    expect(w.components.canCreate([`${id}/${plate}`])).toBe(false);
    expect(w.components.canCreate([w.add('SECTION', 600, 0, 50, 50)])).toBe(false);
    expect(w.components.canCreate([])).toBe(false);
  });
});

describe('making an instance', () => {
  it('works by copying, duplicating and dragging the component', () => {
    const w = workspace();
    const { root } = button(w);
    w.select(root);
    w.commands.copy();
    const [pasted] = w.commands.paste();
    const [duplicate] = w.commands.duplicate([root]);
    w.select(root);
    w.controller.pointerDown({ x: 110, y: 110, alt: true });
    w.controller.pointerMove({ x: 400, y: 400, alt: true });
    w.controller.pointerUp({ x: 400, y: 400, alt: true });
    for (const id of [pasted!, duplicate!, w.selected()[0]!])
      expect(w.node(id)).toMatchObject({ type: 'INSTANCE', component: root, name: 'Button' });
    expect(w.children(w.page).filter((id) => w.store.typeOf(id) === 'COMPONENT')).toEqual([root]);
    expect(w.children(pasted!)).toEqual([]);
  });

  it('keeps the changes of the instance that is copied', () => {
    const w = workspace();
    const { root, label } = button(w);
    const id = w.components.placeAt(root, { x: 500, y: 500 })!;
    w.commands.typeText(`${id}/${label}`, 0, 4, 'Quit');
    w.select(id);
    w.commands.copy();
    w.commands.paste();
    w.commands.duplicate([id]);
    expect(w.texts()).toEqual(['Play', 'Quit', 'Quit', 'Quit']);
  });

  it('never puts a component into itself', () => {
    const w = workspace();
    const { root } = button(w);
    const other = button(w, 'Other').root;
    w.commands.move([other], 0, 300);
    const id = w.components.placeAt(root, { x: 700, y: 700 })!;
    w.commands.reparent(id, root);
    expect(w.store.parentOf(id)).toBe(w.page);
    w.commands.reparent(id, other);
    expect(w.store.parentOf(id)).toBe(other);
    // Now the first one is in the second, so the second cannot be in the first.
    const back = w.components.placeAt(other, { x: 200, y: 130 })!;
    expect(w.store.parentOf(back)).toBe(w.page);
    w.select(back);
    w.commands.copy();
    w.select(root);
    expect(w.store.parentOf(w.commands.paste()[0]!)).toBe(w.page);
    w.controller.pointerDown({ x: 200, y: 130 });
    w.controller.pointerMove({ x: 210, y: 135 });
    w.controller.pointerUp({ x: 210, y: 135 });
    expect(w.store.parentOf(back)).toBe(w.page);
    expect(w.components.canSwap([id], other)).toBe(false);
    w.commands.reparent(root, other);
    expect(w.store.parentOf(root)).toBe(w.page);
  });
});

describe('changing an instance', () => {
  function placed() {
    const w = workspace();
    const made = button(w);
    const id = w.components.placeAt(made.root, { x: 500, y: 400 })!;
    return { w, id, ...made, inLabel: `${id}/${made.label}`, inPlate: `${id}/${made.plate}` };
  }

  it('is kept by the instance and leaves the component alone', () => {
    const { w, id, inPlate, inLabel, plate, label } = placed();
    const component = JSON.stringify([w.store.getNode(plate), w.store.getNode(label)]);
    w.steps(() => w.commands.edit([inPlate], () => ({ fills: BLUE, opacity: 0.5 })));
    w.commands.setTextLayout([inLabel], { textAlign: 'CENTER' });
    w.commands.styleText([inLabel], { fontSize: 30 });
    expect(w.node(inPlate).properties).toMatchObject({ fills: BLUE, opacity: 0.5 });
    expect(Object.keys(w.store.getNode(id)!.properties.overrides).sort()).toEqual(
      [`${plate}:fills`, `${plate}:opacity`, `${label}:textStyle.fontSize`, `${label}:textStyle.textAlign`].sort(),
    );
    expect(JSON.stringify([w.store.getNode(plate), w.store.getNode(label)])).toBe(component);
  });

  it('can be typed, in one step per pause, with styles for single words', () => {
    const { w, inLabel, label } = placed();
    w.select(inLabel);
    w.controller.setTextShaper(fakeShaper);
    w.controller.enterSelection();
    const editing = w.controller.textEditing!;
    expect(editing.range).toEqual({ start: 0, end: 4 });
    editing.replace(0, 4, 'Buy');
    editing.replace(3, 3, ' now');
    expect(editing.text).toBe('Buy now');
    w.commands.styleText([inLabel], { fontWeight: 700 }, { start: 4, end: 7 });
    editing.select(7);
    editing.replace(7, 7, '!');
    w.controller.escape();
    expect(w.node(inLabel).properties).toMatchObject({
      characters: 'Buy now!',
      styledRanges: [{ start: 4, end: 8, style: { fontWeight: 700 } }],
    });
    expect(w.node(label).properties.characters).toBe('Play');
    w.commands.undo();
    expect(w.node(inLabel).properties.characters).toBe('Play');
  });

  it('cannot add, delete, move or reorder what is inside', () => {
    const { w, id, inPlate, inLabel } = placed();
    const before = w.scene.childrenOf(id);
    const frame = w.node(inPlate).bounds;
    w.commands.move([inPlate], 10, 10);
    w.commands.reorder([inPlate], 'front');
    w.commands.group([inPlate, inLabel]);
    w.commands.duplicate([inPlate]);
    w.commands.reparent(inPlate, w.page);
    w.commands.reparent(w.add('RECTANGLE', 0, 0, 5, 5), id);
    w.commands.reparent(w.add('RECTANGLE', 0, 0, 5, 5), inPlate);
    w.select(inPlate);
    w.controller.keyDown({ key: 'ArrowLeft', code: 'ArrowLeft' });
    expect(w.node(inPlate).bounds).toEqual(frame);
    expect(w.scene.childrenOf(id)).toEqual(before);
    expect(w.store.getChildren(id)).toEqual([]);
    w.commands.delete([inPlate]);
    expect(w.node(inPlate).visible).toBe(false);
    expect(w.selected()).toEqual([inPlate]);
  });

  it('moves the whole instance when a layer inside is dragged', () => {
    const { w, id, inPlate } = placed();
    w.controller.pointerDown({ x: 410, y: 380, mod: true });
    w.controller.pointerMove({ x: 440, y: 400, mod: true });
    w.controller.pointerUp({ x: 440, y: 400, mod: true });
    expect(w.selected()).toEqual([inPlate]);
    expect(w.node(id).bounds).toMatchObject({ x: 430, y: 390 });
  });

  it('selects the instance first, and the layers inside with a double or a deep click', () => {
    const { w, id, inPlate } = placed();
    const click = (more = {}) => {
      w.controller.pointerDown({ x: 410, y: 380, ...more });
      w.controller.pointerUp({ x: 410, y: 380, ...more });
      return w.selected();
    };
    expect(click()).toEqual([id]);
    expect(click({ clicks: 2 })).toEqual([inPlate]);
    w.controller.selection.clear();
    expect(click({ mod: true })).toEqual([inPlate]);
    w.controller.selectParent();
    expect(w.selected()).toEqual([id]);
  });

  it('can be taken back one by one or all at once', () => {
    const { w, id, inPlate, inLabel } = placed();
    w.commands.edit([inPlate], () => ({ fills: BLUE, opacity: 0.5 }));
    w.commands.typeText(inLabel, 0, 4, 'Quit');
    w.commands.resize(id, 300, 100);
    w.commands.rename(id, 'Mine');
    expect(w.node(id).box).toMatchObject({ width: 300, height: 100 });
    w.steps(() => w.components.reset([inPlate], 'fills'));
    expect(w.node(inPlate).properties).toMatchObject({ opacity: 0.5 });
    expect(w.node(inPlate).properties.fills).not.toEqual(BLUE);
    w.steps(() => w.components.reset([id]));
    expect(w.components.hasChanges([id])).toBe(false);
    expect(w.node(id)).toMatchObject({ name: 'Mine', box: { width: 200, height: 60 } });
    expect(w.node(inLabel).properties.characters).toBe('Play');
  });

  it('survives swapping, by the names of the layers', () => {
    const { w, id, inLabel, root } = placed();
    const other = button(w, 'Round');
    w.commands.typeText(inLabel, 0, 4, 'Quit');
    w.steps(() => w.components.swap([id], other.root));
    expect(w.node(id)).toMatchObject({ name: 'Round', component: other.root });
    expect(w.node(`${id}/${other.label}`).properties.characters).toBe('Quit');
    w.components.reset([`${id}/${other.label}`]);
    w.components.swap([id], root);
    expect(w.node(inLabel).properties.characters).toBe('Play');
  });
});

describe('detaching', () => {
  it('leaves a frame that looks the same, at the same place and with the same id', () => {
    const w = workspace();
    const inner = button(w);
    const popup = w.add('FRAME', 0, 300, 420, 200);
    w.commands.edit([popup], () => ({ cornerRadius: 12, clipContent: true, fills: RED }));
    const nested = w.components.placeAt(inner.root, { x: 200.4, y: 400 })!;
    w.commands.typeText(`${nested}/${inner.label}`, 0, 4, 'Okay');
    w.components.create([popup]);
    const id = w.components.placeAt(popup, { x: 500.3, y: 600.7 })!;
    w.commands.rotateBy([id], 17);
    w.commands.edit([id], () => ({ opacity: 0.6 }));
    w.commands.resize(id, 500, 220.5);
    w.commands.typeText(`${id}/${nested}/${inner.label}`, 0, 4, 'Buy');
    w.commands.edit([`${id}/${nested}/${inner.plate}`], () => ({ fills: BLUE }));
    const before = w.picture();
    w.steps(() => w.components.detach([id]));
    expect(w.picture()).toEqual(before);
    expect(w.node(id)).toMatchObject({ type: 'FRAME' });
    expect(w.node(id).component).toBeUndefined();
    const [kept] = w.children(id);
    expect(w.node(kept!)).toMatchObject({ type: 'INSTANCE', component: inner.root });
    // What is still an instance goes on following its component.
    w.commands.edit([inner.root], () => ({ fills: BLUE }));
    expect(w.node(kept!).properties.fills).toEqual(BLUE);
    w.components.detach([kept!]);
    w.commands.edit([popup], () => ({ fills: BLUE }));
    expect(w.node(id).properties.fills).toEqual(RED);
  });
});

describe('a component that is deleted', () => {
  function gone(remove: (w: Workspace, root: string, frame: string) => void) {
    const w = workspace();
    const { root, label } = button(w);
    const frame = w.add('FRAME', 0, 0, 400, 300);
    w.commands.reparent(root, frame);
    const id = w.components.placeAt(root, { x: 700, y: 600 })!;
    w.commands.typeText(`${id}/${label}`, 0, 4, 'Quit');
    const before = w.picture([id]);
    expect(w.components.stateOf(root)).toBeUndefined();
    remove(w, root, frame);
    expect(w.picture([id])).toEqual(before);
    expect(w.components.stateOf(root)).toBe('removed');
    return { w, root, id, frame, label, before };
  }

  it('is still shown by its instances and comes back where it was', () => {
    const { w, root, id, frame, before } = gone((space, component) => space.commands.delete([component]));
    w.select(id);
    expect(w.controller.canRestoreComponent()).toBe(true);
    w.steps(() => w.controller.restoreComponent());
    expect(w.store.parentOf(root)).toBe(frame);
    expect(w.components.stateOf(root)).toBeUndefined();
    expect(w.picture([id])).toEqual(before);
    w.commands.edit([root], () => ({ fills: BLUE }));
    expect(w.node(id).properties.fills).toEqual(BLUE);
  });

  it('comes back beside an instance when its frame is gone too', () => {
    const { w, root, id } = gone((space, _, frame) => space.commands.delete([frame]));
    w.steps(() => void w.components.restore(root, id));
    expect(w.store.parentOf(root)).toBe(w.page);
    expect(w.node(root).bounds.x).toBeGreaterThan(800);
  });

  it('comes back when its page was deleted, also by undo', () => {
    const w = workspace();
    const second = w.commands.addPage();
    const { root } = button(w);
    const id = w.components.placeAt(root, { x: 700, y: 600 })!;
    w.controller.setPage(second);
    const elsewhere = w.components.placeAt(root, { x: 100, y: 100 })!;
    w.commands.deletePage(w.page);
    expect(w.texts()).toEqual(['Play']);
    expect(w.components.stateOf(root)).toBe('removed');
    w.commands.undo();
    expect(w.components.stateOf(root)).toBeUndefined();
    expect(w.controller.pageOf(id)).toBe(w.page);
    w.commands.redo();
    expect(w.components.restore(root, elsewhere)).toBe(root);
    expect(w.store.parentOf(root)).toBe(second);
  });

  it('is made again when it was deleted for good, and the instances keep their changes', () => {
    const { w, root, id, before } = gone((space, component) =>
      space.store.transact('old version', (store) => store.deleteNode(component)),
    );
    let restored = '';
    w.steps(() => void (restored = w.components.restore(root, id)!));
    expect(restored).not.toBe(root);
    expect(w.node(id).component).toBe(restored);
    expect(w.picture([id])).toEqual(before);
    w.commands.edit([restored], () => ({ fills: BLUE }));
    expect(w.node(id).properties.fills).toEqual(BLUE);
  });

  it('comes back for good after it was deleted together with its frame by an older version', () => {
    const { w, root, id } = gone((space, _, frame) =>
      space.store.transact('old version', (store) => store.deleteNode(frame)),
    );
    w.steps(() => expect(w.components.restore(root, id)).toBe(root));
    expect(w.store.parentOf(root)).toBe(w.page);
  });

  it('is offered again when undoing took away that it is a component', () => {
    const w = workspace();
    const frame = w.add('FRAME', 0, 0, 50, 50);
    w.components.create([frame]);
    const other = open(DocumentStore.fromSnapshot(w.store.snapshot()));
    const id = other.components.placeAt(frame, { x: 300, y: 300 })!;
    w.commands.undo();
    w.store.importRemote(other.store.exportUpdates());
    expect(w.components.stateOf(frame)).toBe('plain');
    expect(w.node(id)).toMatchObject({ component: frame, visible: true });
    w.components.restore(frame, id);
    expect(w.components.stateOf(frame)).toBeUndefined();
  });

  it('comes back as itself when it was cut and is pasted', () => {
    const w = workspace();
    const { root } = button(w);
    const id = w.components.placeAt(root, { x: 700, y: 600 })!;
    w.select(root);
    w.commands.copy();
    w.commands.delete();
    expect(w.commands.paste()).toEqual([root]);
    expect(w.components.stateOf(root)).toBeUndefined();
    expect(w.node(id).component).toBe(root);
    expect(w.node(w.commands.paste()[0]!)).toMatchObject({ type: 'INSTANCE', component: root });
  });
});

describe('pasting into another file', () => {
  it('leaves plain layers when the component stays behind', () => {
    const clipboard = memoryClipboard();
    const [from, to] = [workspace(clipboard), workspace(clipboard)];
    const { root, label } = button(from);
    const id = from.components.placeAt(root, { x: 500, y: 400 })!;
    from.commands.typeText(`${id}/${label}`, 0, 4, 'Quit');
    from.select(id);
    from.commands.copy();
    const counts: number[] = [];
    to.commands.onPlainPaste = (count) => counts.push(count);
    const [pasted] = to.commands.paste({ at: { x: 500, y: 400 } });
    expect(counts).toEqual([1]);
    expect(to.node(pasted!)).toMatchObject({ type: 'FRAME', name: 'Button' });
    expect(to.picture()).toEqual(from.picture([id]));
  });

  it('brings a component along and connects the instances that come with it', () => {
    const clipboard = memoryClipboard();
    const [from, to] = [workspace(clipboard), workspace(clipboard)];
    const { root, label } = button(from);
    const id = from.components.placeAt(root, { x: 500, y: 400 })!;
    from.commands.typeText(`${id}/${label}`, 0, 4, 'Quit');
    from.select(id, root);
    from.commands.copy();
    const pasted = to.commands.paste({ at: { x: 300, y: 300 } });
    expect(pasted.map((each) => to.store.typeOf(each))).toEqual(['COMPONENT', 'INSTANCE']);
    expect(to.texts()).toEqual(['Play', 'Quit']);
    to.commands.edit([pasted[0]!], () => ({ fills: BLUE }));
    expect(to.node(pasted[1]!).properties.fills).toEqual(BLUE);
    expect(to.store.getNode(pasted[0]!)!.properties.componentKey).not.toBe(
      from.store.getNode(root)!.properties.componentKey,
    );
  });
});

const fakeShaper = {
  measure: ({ text }: { text: string }) => ({ width: text.length * 8, height: 20 }),
  ink: () => undefined,
  lines: () => [],
  caret: () => ({ x: 0, top: 0, bottom: 20 }),
  selection: () => [],
  indexAt: () => 0,
  glyphs: () => [],
  isReady: () => true,
  prepare: () => Promise.resolve(),
  missingFonts: () => [],
};
