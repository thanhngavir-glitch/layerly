import { describe, expect, it } from 'vitest';
import { DocumentStore, type NodeType } from '@design-studio/document';
import { SceneGraph } from '@design-studio/scene';
import { applyMatrix, type Point, type Rect } from '@design-studio/geometry';
import { CommandBus, type AlignEdge } from './commands.js';
import type { SelectionState } from './selection.js';

function workspace() {
  const store = new DocumentStore();
  const page = store.createNode('PAGE', undefined, { name: 'Page 1' });
  store.doc.commit();
  store.undo.clear();
  const scene = new SceneGraph(store);
  scene.setPage(page);
  scene.rebuild();
  let selection: SelectionState = { nodeIds: [] };
  const bus = new CommandBus(
    store,
    () => selection,
    (next) => {
      selection = next;
      store.setSelection(store.peerId, { nodeIds: [...next.nodeIds] });
    },
    scene,
  );
  const add = (type: NodeType, x: number, y: number, width: number, height: number, parent?: string) =>
    bus.create(type, { x, y, width, height }, parent);
  const state = () => JSON.stringify(store.toJSON().nodes);
  const children = (id: string = page) => store.getChildren(id);
  const corner = (id: string, point: Point = { x: 0, y: 0 }) => {
    const { x, y } = applyMatrix(scene.getNode(id)!.transform, point);
    return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
  };
  return {
    store,
    page,
    scene,
    bus,
    add,
    state,
    children,
    corner,
    select: (...nodeIds: string[]) => void (selection = { nodeIds }),
    selected: () => selection.nodeIds,
  };
}
type Workspace = ReturnType<typeof workspace>;
const roundBox = ({ x, y, width, height }: Rect) =>
  [x, y, width, height].map((value) => Math.round(value * 100) / 100);

describe('undo', () => {
  const cases: [string, (w: Workspace, ids: string[]) => unknown][] = [
    ['create', (w) => w.add('STAR', 5, 5, 40, 40)],
    ['edit', ({ bus }, ids) => bus.edit(ids, () => ({ opacity: 0.5 }))],
    ['rename', ({ bus }, [a]) => bus.rename(a!, 'Card')],
    ['hide', ({ bus }, ids) => bus.setVisible(ids, false)],
    ['lock', ({ bus }, ids) => bus.setLocked(ids, true)],
    ['move', ({ bus }, ids) => bus.move(ids, 30, -5)],
    ['resize', ({ bus }, [a]) => bus.resize(a!, 11, 12)],
    ['rotate', ({ bus }, ids) => bus.rotateBy(ids, 30)],
    ['flip', ({ bus }, ids) => bus.flip(ids, 'x')],
    ['align', ({ bus }, ids) => bus.align(ids, 'bottom')],
    ['delete', ({ bus }, ids) => bus.delete(ids)],
    ['group', ({ bus }, ids) => bus.group(ids)],
    ['frame selection', ({ bus }, ids) => bus.frameSelection(ids)],
    ['bring to front', ({ bus }, [a]) => bus.bringToFront(a!)],
    ['send to back', ({ bus }, [, b]) => bus.sendToBack(b!)],
    ['duplicate', ({ bus }, ids) => bus.duplicate(ids)],
    ['add page', ({ bus }) => bus.addPage()],
  ];
  it.each(cases)('%s is one step back and one step forward', (_name, run) => {
    const w = workspace();
    const ids = [w.add('RECTANGLE', 0, 0, 100, 50), w.add('ELLIPSE', 200, 80, 60, 60)];
    const before = w.state();
    run(w, ids);
    const after = w.state();
    expect(after).not.toBe(before);
    expect(w.bus.undo()).toBe(true);
    expect(w.state()).toBe(before);
    expect(w.bus.redo()).toBe(true);
    expect(w.state()).toBe(after);
  });

  it('treats a whole gesture as one step and can take it back', () => {
    const w = workspace();
    const id = w.add('RECTANGLE', 0, 0, 100, 50);
    const before = w.state();
    w.bus.beginGesture();
    for (let step = 0; step < 5; step += 1) w.bus.move([id], 10, 0);
    w.bus.endGesture();
    expect(w.scene.getNode(id)!.bounds.x).toBe(50);
    w.bus.undo();
    expect(w.state()).toBe(before);
    w.bus.beginGesture();
    w.bus.move([id], 10, 0);
    w.bus.cancelGesture();
    expect(w.state()).toBe(before);
    w.bus.beginGesture();
    w.bus.cancelGesture();
    expect(w.state()).toBe(before);
  });

  it('brings back the selection that belonged to the state', () => {
    const w = workspace();
    const a = w.add('RECTANGLE', 0, 0, 10, 10);
    const b = w.add('RECTANGLE', 20, 0, 10, 10);
    w.bus.delete([a, b]);
    expect(w.selected()).toEqual([]);
    w.bus.undo();
    expect(w.selected()).toEqual([b]);
  });
});

describe('names', () => {
  it('numbers layers only when the plain name is taken', () => {
    const w = workspace();
    const ids = [0, 1, 2].map((x) => w.add('LINE', x, 0, 10, 0));
    expect(ids.map((id) => w.scene.getNode(id)!.name)).toEqual(['Line', 'Line 2', 'Line 3']);
  });
});

describe('geometry', () => {
  it('moves a layer inside a rotated frame along the world axes', () => {
    const w = workspace();
    const frame = w.add('FRAME', 0, 0, 200, 200);
    const child = w.add('RECTANGLE', 20, 30, 40, 40, frame);
    w.bus.rotate(frame, 90);
    const before = w.corner(child);
    w.bus.move([child], 15, 0);
    expect(w.corner(child)).toEqual({ x: before.x + 15, y: before.y });
  });

  it('moves a frame and a selected layer inside it only once', () => {
    const w = workspace();
    const frame = w.add('FRAME', 0, 0, 200, 200);
    const child = w.add('RECTANGLE', 20, 30, 40, 40, frame);
    w.bus.move([frame, child], 10, 10);
    expect(w.corner(child)).toEqual({ x: 30, y: 40 });
  });

  it('resizes from the top left corner, also when rotated', () => {
    const w = workspace();
    const id = w.add('RECTANGLE', 100, 100, 80, 40);
    w.bus.rotate(id, 30);
    const before = w.corner(id);
    w.bus.resize(id, 160, 100);
    expect(w.corner(id)).toEqual(before);
    expect(w.scene.getNode(id)!.box).toEqual({ x: 0, y: 0, width: 160, height: 100 });
  });

  it('keeps the ratio when asked to', () => {
    const w = workspace();
    const id = w.add('RECTANGLE', 0, 0, 80, 40);
    w.bus.setSize([id], { width: 200 }, true);
    expect(w.scene.getNode(id)!.box).toMatchObject({ width: 200, height: 100 });
  });

  it('resizes a group by stretching its layers', () => {
    const w = workspace();
    const a = w.add('RECTANGLE', 10, 10, 20, 20);
    const b = w.add('ELLIPSE', 50, 50, 40, 20);
    const group = w.bus.group([a, b])!;
    w.bus.setSize([group], { width: 160, height: 120 });
    expect(roundBox(w.scene.getNode(group)!.bounds)).toEqual([10, 10, 160, 120]);
    expect(roundBox(w.scene.getNode(b)!.bounds)).toEqual([90, 90, 80, 40]);
  });

  it('gives a flat line a height', () => {
    const w = workspace();
    const id = w.bus.create('LINE', { x: 0, y: 0, width: 50, height: 0 }, undefined, {
      points: [{ x: 0, y: 0 }, { x: 50, y: 0 }],
    });
    w.bus.setSize([id], { height: 30 });
    expect(w.scene.getNode(id)!.properties).toMatchObject({
      bounds: { x: 0, y: 0, width: 50, height: 30 },
      points: [{ x: 0, y: 0 }, { x: 50, y: 30 }],
    });
  });

  it('flips in place and twice gives the start again', () => {
    const w = workspace();
    const id = w.add('STAR', 10, 20, 60, 40);
    w.bus.rotate(id, 25);
    const corner = w.corner(id);
    const center = w.corner(id, { x: 30, y: 20 });
    w.bus.flip(id, 'x');
    expect(w.corner(id)).toEqual({ x: Math.round((2 * center.x - corner.x) * 100) / 100, y: corner.y });
    expect(w.scene.getNode(id)!.properties.transform.rotation).toBe(-25);
    w.bus.flip(id, 'x');
    expect(w.corner(id)).toEqual(corner);
  });

  it('flips several layers about their common centre', () => {
    const w = workspace();
    const a = w.add('RECTANGLE', 0, 0, 20, 20);
    const b = w.add('RECTANGLE', 80, 0, 20, 20);
    w.bus.flip([a, b], 'x');
    expect(w.scene.getNode(a)!.bounds.x).toBe(80);
    expect(w.scene.getNode(b)!.bounds.x).toBe(0);
  });

  it('changes the data of a horizontal line that is flipped vertically', () => {
    const w = workspace();
    const id = w.bus.create('LINE', { x: 0, y: 0, width: 50, height: 0 });
    const before = w.state();
    w.bus.flip(id, 'y');
    expect(w.state()).not.toBe(before);
  });

  it('rotates several layers as one', () => {
    const w = workspace();
    const a = w.add('RECTANGLE', 0, 0, 20, 20);
    const b = w.add('RECTANGLE', 80, 0, 20, 20);
    w.bus.rotateBy([a, b], 90);
    expect(roundBox(w.scene.getNode(a)!.bounds)).toEqual([40, -40, 20, 20]);
    expect(roundBox(w.scene.getNode(b)!.bounds)).toEqual([40, 40, 20, 20]);
  });

  it.each<[AlignEdge, number[]]>([
    ['left', [0, 0, 0, 50]],
    ['center', [30, 0, 0, 50]],
    ['right', [60, 0, 0, 50]],
    ['top', [0, 0, 20, 0]],
    ['middle', [0, 30, 20, 0]],
    ['bottom', [0, 60, 20, 0]],
  ])('aligns %s', (edge, [ax, ay, bx, by]) => {
    const w = workspace();
    const a = w.add('RECTANGLE', 0, 0, 40, 40);
    const b = w.add('RECTANGLE', 20, 50, 80, 50);
    // Both together cover 0..100 in each direction.
    w.bus.align([a, b], edge);
    const horizontal = ['left', 'center', 'right'].includes(edge);
    const [first, second] = [w.scene.getNode(a)!.bounds, w.scene.getNode(b)!.bounds];
    expect([first.x, first.y]).toEqual([ax, ay]);
    if (horizontal) expect(second.y).toBe(by);
    else expect(second.x).toBe(bx);
  });

  it('aligns a single layer with its frame', () => {
    const w = workspace();
    const frame = w.add('FRAME', 100, 100, 200, 100);
    const child = w.add('RECTANGLE', 5, 5, 50, 20, frame);
    w.bus.align([child], 'right');
    w.bus.align([child], 'middle');
    expect(w.scene.getNode(child)!.properties.bounds).toMatchObject({ x: 150, y: 40 });
  });
});

describe('structure', () => {
  it('keeps the place on the canvas when the parent changes', () => {
    const w = workspace();
    const frame = w.add('FRAME', 100, 50, 300, 300);
    w.bus.rotate(frame, 40);
    const shape = w.add('RECTANGLE', 220, 180, 60, 30);
    const before = w.corner(shape);
    w.bus.reparent(shape, frame);
    expect(w.store.parentOf(shape)).toBe(frame);
    expect(w.corner(shape)).toEqual(before);
    w.bus.reparent(shape, w.page);
    expect(w.corner(shape)).toEqual(before);
    expect(w.scene.getNode(shape)!.properties.transform.rotation).toBe(0);
  });

  it('never puts a layer inside itself', () => {
    const w = workspace();
    const outer = w.add('FRAME', 0, 0, 100, 100);
    const inner = w.add('FRAME', 0, 0, 50, 50, outer);
    w.bus.reparent(outer, inner);
    expect(w.store.parentOf(outer)).toBe(w.page);
  });

  it('groups layers in place, at the height of the frontmost one', () => {
    const w = workspace();
    const [a, b, c, d] = [0, 1, 2, 3].map((x) => w.add('RECTANGLE', x * 30, 10, 20, 20)) as [
      string,
      string,
      string,
      string,
    ];
    const group = w.bus.group([c, a])!;
    expect(w.children()).toEqual([b, group, d]);
    expect(w.children(group)).toEqual([a, c]);
    expect(w.corner(c)).toEqual({ x: 60, y: 10 });
    expect(roundBox(w.scene.getNode(group)!.bounds)).toEqual([0, 10, 80, 20]);
    w.bus.ungroup([group]);
    expect(w.children()).toEqual([b, a, c, d]);
    expect(w.corner(c)).toEqual({ x: 60, y: 10 });
    expect(w.selected()).toEqual([a, c]);
  });

  it('removes a group when its last layer leaves', () => {
    const w = workspace();
    const a = w.add('RECTANGLE', 0, 0, 10, 10);
    const group = w.bus.group([a])!;
    w.bus.reparent(a, w.page);
    expect(w.store.getNode(group)).toBeUndefined();
  });

  it('frames the selection without changing how it looks', () => {
    const w = workspace();
    const a = w.add('RECTANGLE', 10, 10, 20, 20);
    const frame = w.bus.frameSelection([a])!;
    const node = w.scene.getNode(frame)!;
    expect(node.type).toBe('FRAME');
    expect(node.properties.fills).toEqual([]);
    expect(roundBox(node.bounds)).toEqual([10, 10, 20, 20]);
    expect(w.children(frame)).toEqual([a]);
  });

  it('changes the order of several layers together', () => {
    const w = workspace();
    const [a, b, c, d] = [0, 1, 2, 3].map((x) => w.add('RECTANGLE', x, 0, 9, 9)) as [
      string,
      string,
      string,
      string,
    ];
    w.bus.reorder([c, a], 'front');
    expect(w.children()).toEqual([b, d, a, c]);
    w.bus.reorder([c, d], 'back');
    expect(w.children()).toEqual([d, c, b, a]);
    w.bus.reorder([d], 'forward');
    expect(w.children()).toEqual([c, d, b, a]);
    w.bus.reorder([a], 'backward');
    expect(w.children()).toEqual([c, d, a, b]);
  });

  it('keeps at least one page', () => {
    const w = workspace();
    expect(w.bus.deletePage(w.page)).toBe(false);
    const second = w.bus.addPage();
    expect(w.bus.pages().map((page) => page.name)).toEqual(['Page 1', 'Page 2']);
    expect(w.bus.deletePage(second)).toBe(true);
    expect(w.bus.pages()).toHaveLength(1);
  });
});

describe('clipboard', () => {
  it('pastes everything inside a frame and selects the copy', () => {
    const w = workspace();
    const frame = w.add('FRAME', 100, 100, 200, 200);
    w.add('ELLIPSE', 10, 10, 20, 20, frame);
    w.bus.copy([frame]);
    const [copy] = w.bus.paste();
    expect(w.selected()).toEqual([copy]);
    expect(w.store.parentOf(copy!)).toBe(w.page);
    expect(w.children(copy).map((id) => w.scene.getNode(id)!.type)).toEqual(['ELLIPSE']);
    expect(w.corner(copy!)).toEqual({ x: 110, y: 110 });
    const [again] = w.bus.paste();
    expect(w.store.parentOf(again!)).toBe(w.page);
    expect(w.corner(again!)).toEqual({ x: 120, y: 120 });
  });

  it('pastes into a selected frame and to a given point', () => {
    const w = workspace();
    const frame = w.add('FRAME', 100, 100, 200, 200);
    const shape = w.add('RECTANGLE', 600, 600, 20, 20);
    w.bus.copy([shape]);
    w.select(frame);
    const [inside] = w.bus.paste();
    expect(w.store.parentOf(inside!)).toBe(frame);
    expect(w.corner(inside!)).toEqual({ x: 190, y: 190 });
    const [here] = w.bus.paste({ at: { x: 50, y: 60 }, parentId: w.page });
    expect(w.corner(here!)).toEqual({ x: 40, y: 50 });
  });

  it('puts a duplicate right above its original', () => {
    const w = workspace();
    const a = w.add('RECTANGLE', 0, 0, 10, 10);
    const b = w.add('RECTANGLE', 50, 0, 10, 10);
    const [copy] = w.bus.duplicate([a]);
    expect(w.children()).toEqual([a, copy, b]);
  });
});
