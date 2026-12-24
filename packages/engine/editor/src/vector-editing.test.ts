import { describe, expect, it } from 'vitest';
import { DocumentStore } from '@design-studio/document';
import { applyMatrix, facesOf } from '@design-studio/geometry';
import { EditorController } from './controller.js';
import type { PointerInput } from './gestures.js';
import { networkOf } from './vector-editing.js';

type Options = Omit<PointerInput, 'x' | 'y'>;
type At = [number, number];

function editor(store = new DocumentStore()) {
  if (store.getChildren().length === 0) store.createNode('PAGE', undefined, { name: 'Page 1' });
  store.doc.commit();
  store.undo.clear();
  const c = new EditorController(store, { mac: true });
  c.resizeView({ width: 1000, height: 800 });
  const drag = (from: At, to: At, options: Options = {}) => {
    c.pointerDown({ x: from[0], y: from[1], ...options });
    for (let step = 1; step <= 4; step += 1)
      c.pointerMove({
        x: from[0] + ((to[0] - from[0]) * step) / 4,
        y: from[1] + ((to[1] - from[1]) * step) / 4,
        ...options,
      });
    c.pointerUp({ x: to[0], y: to[1], ...options });
  };
  const click = ([x, y]: At, options: Options = {}) => {
    c.pointerMove({ x, y, ...options });
    c.pointerDown({ x, y, ...options });
    c.pointerUp({ x, y, ...options });
  };
  const doubleClick = (at: At) => {
    click(at, { clicks: 1 });
    click(at, { clicks: 2 });
  };
  const key = (name: string, options = {}) => c.keyDown({ key: name, ...options });
  const undo = () => key('z', { metaKey: true });
  const redo = () => key('z', { metaKey: true, shiftKey: true });
  const layer = () => c.selectedNodes()[0]!;
  const network = () => networkOf(layer());
  /** The points of the selected layer, on the page. */
  const points = () =>
    network().vertices.map((vertex) => {
      const { x, y } = applyMatrix(layer().transform, vertex);
      return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
    });
  const count = () => store.getNodeIds().length - 1;
  const triangle = () => {
    c.setTool('pen');
    click([100, 100]);
    click([200, 100]);
    click([200, 200]);
    click([100, 100]);
  };
  const shape = (tool: 'rectangle' | 'ellipse' | 'star' | 'polygon') => {
    c.setTool(tool);
    drag([100, 100], [300, 200]);
    return c.selection.value.nodeIds[0]!;
  };
  return { c, store, drag, click, doubleClick, key, undo, redo, layer, network, points, count, triangle, shape };
}

describe('the pen', () => {
  it('adds points, closes the outline and gives it a box', () => {
    const e = editor();
    e.triangle();
    expect(e.count()).toBe(1);
    expect(e.points()).toEqual([[100, 100], [200, 100], [200, 200]]);
    expect(e.network().segments).toHaveLength(3);
    expect(facesOf(e.network())).toHaveLength(1);
    expect(e.layer().bounds).toEqual({ x: 100, y: 100, width: 100, height: 100 });
    e.key('Enter');
    expect(e.c.mode).toBeUndefined();
    expect(e.c.activeTool).toBe('move');
    expect(e.layer().type).toBe('VECTOR');
  });

  it('undoes and redoes one point at a time, and goes on from the last one', () => {
    const e = editor();
    e.c.setTool('pen');
    e.click([100, 100]);
    e.click([200, 100]);
    e.click([200, 200]);
    e.undo();
    expect(e.points()).toEqual([[100, 100], [200, 100]]);
    e.redo();
    expect(e.points()).toHaveLength(3);
    e.undo();
    e.click([300, 100]);
    expect(e.points()).toEqual([[100, 100], [200, 100], [300, 100]]);
    e.undo();
    e.undo();
    expect(e.points()).toEqual([[100, 100]]);
    e.undo();
    expect(e.count()).toBe(0);
    expect(e.c.mode).toBeUndefined();
    e.redo();
    e.click([150, 180]);
    expect(e.points()).toEqual([[100, 100], [150, 180]]);
  });

  it('leaves nothing behind when only one point was set', () => {
    const e = editor();
    e.c.setTool('pen');
    e.click([100, 100]);
    expect(e.count()).toBe(1);
    e.key('Escape');
    expect([e.count(), e.c.mode, e.c.activeTool]).toEqual([0, undefined, 'move']);
    expect(e.store.undoLocal()).toBe(false);
  });

  it('pulls curves out of points, mirrored unless Alt is held', () => {
    const e = editor();
    e.c.setTool('pen');
    e.drag([100, 100], [100, 50]);
    e.drag([200, 100], [200, 150]);
    e.click([300, 100]);
    const [first, second] = e.network().segments;
    expect(first).toMatchObject({ tangentStart: { x: 0, y: -50 }, tangentEnd: { x: 0, y: -50 } });
    expect(second).toMatchObject({ tangentStart: { x: 0, y: 50 }, tangentEnd: { x: 0, y: 0 } });
    e.drag([400, 100], [400, 160], { alt: true });
    e.click([500, 100]);
    expect(e.network().segments[2]).toMatchObject({ tangentEnd: { x: 0, y: 0 } });
    expect(e.network().segments[3]).toMatchObject({ tangentStart: { x: 0, y: 60 } });
  });

  it('snaps to round angles while Shift is held and shows the next segment', () => {
    const e = editor();
    e.c.setTool('pen');
    e.click([100, 100]);
    const before = e.c.overlay().length;
    e.c.pointerMove({ x: 250, y: 104 });
    expect(e.c.overlay().length).toBeGreaterThan(before);
    e.click([200, 104], { shift: true });
    expect(e.points()[1]![1]).toBeCloseTo(100, 0);
  });

  it('goes on from the open end of a line that was finished', () => {
    const e = editor();
    e.c.setTool('pen');
    e.click([100, 100]);
    e.click([200, 100]);
    e.key('Escape');
    expect(e.c.mode?.kind).toBe('vector');
    e.key('Escape');
    expect(e.c.mode).toBeUndefined();
    e.c.selection.clear();
    e.c.setTool('pen');
    e.click([200, 100]);
    e.click([200, 300]);
    expect(e.count()).toBe(1);
    expect(e.points()).toEqual([[100, 100], [200, 100], [200, 300]]);
  });

  it('branches from points and from the middle of segments', () => {
    const e = editor();
    e.triangle();
    e.click([200, 100]);
    e.click([300, 50]);
    expect(e.network().segments).toHaveLength(4);
    e.key('Escape');
    e.click([150, 100]);
    expect([e.points().length, e.network().segments.length]).toEqual([5, 5]);
    e.click([150, 100]);
    e.click([200, 200]);
    expect(e.network().segments).toHaveLength(6);
    expect(facesOf(e.network())).toHaveLength(2);
  });

  it('draws inside the frame that it starts in', () => {
    const e = editor();
    e.c.setTool('frame');
    e.drag([50, 50], [450, 350]);
    const frame = e.layer().id;
    e.c.selection.clear();
    e.triangle();
    expect(e.layer().parentId).toBe(frame);
    expect(e.layer().properties.bounds).toMatchObject({ x: 50, y: 50 });
    expect(e.points()[0]).toEqual([100, 100]);
  });
});

describe('the pencil', () => {
  it('turns a line drawn by hand into a few curves', () => {
    const e = editor();
    e.c.setTool('pencil');
    e.c.pointerDown({ x: 100, y: 200 });
    for (let x = 100; x <= 400; x += 3)
      e.c.pointerMove({ x, y: 200 + Math.sin(x / 40) * 40 });
    expect(e.c.overlay().some((item) => item.kind === 'outline' && item.points.length > 50)).toBe(true);
    e.c.pointerUp({ x: 400, y: 200 + Math.sin(10) * 40 });
    expect(e.count()).toBe(1);
    expect(e.network().segments.length).toBeLessThan(10);
    expect(e.layer().bounds.width).toBeCloseTo(300, 0);
    expect(e.layer().bounds.height).toBeGreaterThan(70);
    expect(e.c.activeTool).toBe('pencil');
    e.undo();
    expect(e.count()).toBe(0);
  });

  it('closes a line that ends where it began', () => {
    const e = editor();
    e.c.setTool('pencil');
    e.c.pointerDown({ x: 300, y: 200 });
    for (let angle = 0; angle <= Math.PI * 2; angle += 0.1)
      e.c.pointerMove({ x: 200 + Math.cos(angle) * 100, y: 200 + Math.sin(angle) * 100 });
    e.c.pointerUp({ x: 300, y: 199 });
    expect(facesOf(e.network())).toHaveLength(1);
    const before = e.network().segments.length;
    e.c.setTool('move');
    e.key('Enter');
    e.c.vectorEditing!.choose('pencil');
    e.drag([150, 200], [250, 230]);
    expect(e.count()).toBe(1);
    expect(e.network().segments.length).toBeGreaterThan(before);
  });
});

describe('editing points', () => {
  it.each([
    ['rectangle', 4],
    ['ellipse', 4],
    ['star', 10],
    ['polygon', 3],
  ] as const)('turns a %s into a vector when a point is moved, not before', (tool, corners) => {
    const e = editor();
    const id = e.shape(tool);
    const [before, type] = [e.layer().bounds, e.layer().type];
    e.key('Enter');
    expect(e.network().vertices).toHaveLength(corners);
    e.key('Escape');
    expect(e.layer().type).toBe(type);
    e.key('Enter');
    const [x, y] = e.points()[0] as At;
    e.drag([x, y], [x - 20, y - 30]);
    expect(e.c.scene.getNode(id)).toMatchObject({ type: 'VECTOR', id });
    expect(e.points()[0]).toEqual([Math.round(x - 20), Math.round(y - 30)]);
    e.undo();
    expect([e.layer().type, e.layer().bounds]).toEqual([type, before]);
    expect(e.c.mode?.kind).toBe('vector');
  });

  it('keeps the rounded corners of a rectangle', () => {
    const e = editor();
    const id = e.shape('rectangle');
    e.c.commands.update(id, 'cornerRadius', 12);
    e.key('Enter');
    e.drag([300, 200], [320, 220]);
    expect(e.network().vertices.map(({ cornerRadius }) => cornerRadius)).toEqual([12, 12, 12, 12]);
    expect(e.layer().properties.cornerRadius).toBe(0);
  });

  it('keeps the other points in place, also in a turned layer', () => {
    const e = editor();
    const id = e.shape('rectangle');
    e.c.commands.setRotation([id], 30);
    e.c.commands.flip([id], 'x');
    e.key('Enter');
    const before = e.points() as At[];
    e.drag(before[2]!, [before[2]![0] + 40, before[2]![1] + 25]);
    const after = e.points() as At[];
    for (const index of [0, 1, 3]) {
      expect(after[index]![0]).toBeCloseTo(before[index]![0], 1);
      expect(after[index]![1]).toBeCloseTo(before[index]![1], 1);
    }
    expect(after[2]![0]).toBeCloseTo(before[2]![0] + 40, -0.5);
  });

  it('opens with a double click and closes with one on the empty canvas', () => {
    const e = editor();
    e.shape('ellipse');
    e.c.selection.clear();
    e.doubleClick([200, 150]);
    expect(e.c.mode?.kind).toBe('vector');
    e.click([600, 600]);
    expect(e.c.mode?.kind).toBe('vector');
    e.doubleClick([600, 600]);
    expect(e.c.mode).toBeUndefined();
  });

  it('adds a point with a double click on a segment and deletes it again', () => {
    const e = editor();
    e.shape('rectangle');
    e.key('Enter');
    e.doubleClick([200, 100]);
    expect(e.points()).toContainEqual([200, 100]);
    expect(e.points()).toHaveLength(5);
    e.key('Backspace', { shiftKey: true });
    expect([e.points().length, facesOf(e.network()).length]).toEqual([4, 1]);
    e.click([300, 200]);
    e.key('Backspace');
    expect([e.points().length, facesOf(e.network()).length]).toEqual([3, 0]);
    e.key('a', { metaKey: true });
    e.key('Backspace');
    expect(e.count()).toBe(0);
  });

  it('switches between corner and curve, and moves handles', () => {
    const e = editor();
    e.shape('rectangle');
    e.key('Enter');
    e.doubleClick([300, 100]);
    const curved = e.network();
    expect(e.c.vectorEditing!.mirroring()).toBe('ANGLE_AND_LENGTH');
    const [end] = curved.segments;
    const tip: At = [300 + end!.tangentEnd.x, 100 + end!.tangentEnd.y];
    e.drag(tip, [tip[0], tip[1] - 30]);
    const [one, two] = e.network().segments;
    expect(two!.tangentStart.x).toBeCloseTo(-one!.tangentEnd.x, 1);
    expect(two!.tangentStart.y).toBeCloseTo(-one!.tangentEnd.y, 1);
    e.c.vectorEditing!.setMirroring('NONE');
    expect(e.c.vectorEditing!.mirroring()).toBe('NONE');
    e.doubleClick([300, 100]);
    expect(e.network().segments[0]!.tangentEnd).toEqual({ x: 0, y: 0 });
  });

  it('bends segments and points while the command key is held', () => {
    const e = editor();
    e.shape('rectangle');
    e.key('Enter');
    e.drag([200, 100], [200, 60], { mod: true });
    expect(e.layer().bounds.y).toBeCloseTo(60, 0);
    e.drag([300, 200], [340, 200], { mod: true });
    expect(e.network().segments[2]!.tangentStart.x).toBeCloseTo(-40);
  });

  it('selects points with a frame and with the lasso, and moves them together', () => {
    const e = editor();
    e.shape('rectangle');
    e.key('Enter');
    e.drag([80, 80], [120, 260]);
    expect(e.c.vectorEditing!.selectedPoints()).toHaveLength(2);
    e.key('ArrowLeft', { shiftKey: true });
    expect(e.layer().bounds).toEqual({ x: 90, y: 100, width: 210, height: 100 });
    e.c.vectorEditing!.choose('lasso');
    e.c.pointerDown({ x: 280, y: 80 });
    for (const [x, y] of [[330, 80], [330, 130], [280, 130]] as At[]) e.c.pointerMove({ x, y });
    e.c.pointerUp({ x: 280, y: 80 });
    expect(e.c.vectorEditing!.selectedPoints()).toHaveLength(1);
    e.c.vectorEditing!.setPosition({ x: 230 });
    expect(e.points()).toContainEqual([320, 100]);
  });

  it('fills and empties areas with the paint bucket', () => {
    const e = editor();
    e.triangle();
    expect(e.layer().properties.fills).toEqual([]);
    e.key('b');
    e.click([180, 120]);
    expect(e.layer().properties.fills).toHaveLength(1);
    e.key('Enter');
    e.c.selection.clear();
    e.click([180, 120]);
    expect(e.layer()?.type).toBe('VECTOR');
    e.key('Enter');
    e.key('b');
    e.click([180, 120]);
    expect(facesOf(e.network())[0]!.filled).toBe(false);
    e.key('Enter');
    e.c.selection.clear();
    e.click([180, 120]);
    expect(e.layer()).toBeUndefined();
  });

  it('grows and turns over with the layer', () => {
    const e = editor();
    e.triangle();
    e.key('Enter');
    const { id } = e.layer();
    e.c.commands.setSize([id], { width: 200 });
    expect(e.points()).toEqual([[100, 100], [300, 100], [300, 200]]);
    e.c.commands.flip([id], 'x');
    expect(e.points()).toEqual([[300, 100], [100, 100], [100, 200]]);
    const [copy] = e.c.commands.duplicate([id]);
    expect(networkOf(e.c.scene.getNode(copy!)!)).toEqual(networkOf(e.c.scene.getNode(id)!));
  });

  it('follows changes that someone else makes, and ends when the layer is deleted', () => {
    const e = editor();
    e.triangle();
    e.key('v');
    e.click([200, 200]);
    const other = DocumentStore.fromSnapshot(e.store.snapshot(), 99);
    const id = e.layer().id;
    const network = structuredClone(e.network());
    network.vertices = network.vertices.slice(0, 2);
    network.segments = network.segments.slice(0, 1);
    other.transact('local', () => other.setProperty(id, 'vectorNetwork', network));
    e.store.importRemote(other.exportUpdates());
    e.c.refresh();
    expect(e.points()).toHaveLength(2);
    expect(e.c.vectorEditing!.selectedPoints()).toHaveLength(0);
    other.transact('local', () => other.deleteNode(id));
    e.store.importRemote(other.exportUpdates());
    e.c.refresh();
    expect(e.c.mode).toBeUndefined();
  });

  it('leaves the shortcuts of the page alone and other tools end it', () => {
    const e = editor();
    e.shape('rectangle');
    e.key('Enter');
    e.key('q');
    expect(e.c.vectorEditing!.tool.value).toBe('lasso');
    e.key('0', { metaKey: true, code: 'Digit0' });
    expect(e.c.mode?.kind).toBe('vector');
    e.key('r');
    expect([e.c.mode, e.c.activeTool]).toEqual([undefined, 'rectangle']);
  });
});
