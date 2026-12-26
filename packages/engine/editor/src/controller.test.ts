import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentStore } from '@design-studio/document';
import type { OverlayItem } from '@design-studio/renderer-api';
import { ACTIONS, SHORTCUT_REGISTRY } from './actions.js';
import { EditorController } from './controller.js';
import type { PointerInput } from './gestures.js';
import { formatKeys, matchesKeys } from './keyboard.js';
import { assignColors, Presence } from './presence.js';
import { TOOL_REGISTRY, type ToolId } from './tools.js';

type Options = Omit<PointerInput, 'x' | 'y'>;
type At = [number, number];

function editor() {
  const store = new DocumentStore();
  const page = store.createNode('PAGE', undefined, { name: 'Page 1' });
  store.doc.commit();
  store.undo.clear();
  const c = new EditorController(store, { mac: true });
  c.resizeView({ width: 1000, height: 800 });
  const press = ([x, y]: At, options: Options = {}) => c.pointerDown({ x, y, ...options });
  const drag = (from: At, to: At, options: Options = {}, release = true) => {
    press(from, options);
    for (let step = 1; step <= 4; step += 1)
      c.pointerMove({
        x: from[0] + ((to[0] - from[0]) * step) / 4,
        y: from[1] + ((to[1] - from[1]) * step) / 4,
        ...options,
      });
    if (release) c.pointerUp({ x: to[0], y: to[1], ...options });
  };
  const click = (at: At, options: Options = {}) => {
    press(at, options);
    c.pointerUp({ x: at[0], y: at[1], ...options });
  };
  const draw = (tool: ToolId, from: At, to: At, options: Options = {}) => {
    c.setTool(tool);
    drag(from, to, options);
    return c.selection.value.nodeIds[0]!;
  };
  const node = (id: string) => c.scene.getNode(id)!;
  const box = (id: string) => {
    const { x, y, width, height } = node(id).bounds;
    return [x, y, width, height].map((value) => Math.round(value * 100) / 100);
  };
  const reset = () => {
    c.selection.clear();
    c.setTool('move');
  };
  const nodes = () => store.getNodeIds().length - 1;
  return { c, store, page, drag, click, draw, node, box, reset, nodes, ids: () => c.selection.value.nodeIds };
}

describe('drawing', () => {
  it.each(TOOL_REGISTRY.filter((tool) => tool.nodeType))(
    '$label creates one layer of the dragged size and returns to Move',
    ({ id: tool, label, nodeType }) => {
      const e = editor();
      const id = e.draw(tool, [100, 100], [260, 180]);
      expect(e.nodes()).toBe(1);
      expect(e.node(id)).toMatchObject({ type: nodeType, name: label, parentId: e.page });
      expect(e.box(id)).toEqual([100, 100, 160, 80]);
      expect(e.c.activeTool).toBe('move');
      e.c.commands.undo();
      expect(e.nodes()).toBe(0);
    },
  );

  it('keeps the direction of a line and gives only arrows a head', () => {
    const e = editor();
    const line = e.draw('line', [300, 100], [100, 200]);
    const arrow = e.draw('arrow', [100, 300], [300, 300]);
    expect(e.node(line).properties.points).toEqual([{ x: 200, y: 0 }, { x: 0, y: 100 }]);
    expect(e.node(line).properties.strokes[0]!.cap).toBe('NONE');
    expect(e.node(arrow).properties.strokes[0]!.cap).toBe('ARROW_LINES');
    expect(e.node(arrow).properties.bounds).toMatchObject({ width: 200, height: 0 });
  });

  it('draws squares and centred shapes', () => {
    const e = editor();
    expect(e.box(e.draw('rectangle', [100, 100], [160, 140], { shift: true }))).toEqual([100, 100, 60, 60]);
    expect(e.box(e.draw('ellipse', [300, 300], [340, 320], { alt: true }))).toEqual([260, 280, 80, 40]);
  });

  it('adds a shape of the usual size on a click, but no line', () => {
    const e = editor();
    e.c.setTool('rectangle');
    e.click([50, 60]);
    expect(e.box(e.ids()[0]!)).toEqual([50, 60, 100, 100]);
    e.c.setTool('line');
    e.click([400, 400]);
    expect(e.nodes()).toBe(1);
  });

  it('puts new layers into the deepest frame under the start point', () => {
    const e = editor();
    const outer = e.draw('frame', [100, 100], [500, 500]);
    const inner = e.draw('frame', [200, 200], [400, 400]);
    const shape = e.draw('ellipse', [250, 250], [600, 300]);
    expect(e.node(inner).parentId).toBe(outer);
    expect(e.node(shape)).toMatchObject({ parentId: inner, properties: { bounds: { x: 50, y: 50 } } });
    expect(e.node(outer).properties.fills[0]!.color).toMatchObject({ r: 1, g: 1, b: 1 });
    expect(e.node(outer).properties.clipContent).toBe(true);
  });

  it('forgets a shape that is cancelled with Escape', () => {
    const e = editor();
    e.c.setTool('rectangle');
    e.drag([100, 100], [200, 200], {}, false);
    expect(e.nodes()).toBe(1);
    expect(e.c.keyDown({ key: 'Escape' })).toBe(true);
    expect(e.nodes()).toBe(0);
  });
});

describe('selecting', () => {
  it('picks children of a top level frame, and the frame on its background', () => {
    const e = editor();
    const frame = e.draw('frame', [100, 100], [500, 500]);
    const shape = e.draw('rectangle', [150, 150], [250, 250]);
    e.reset();
    e.click([200, 200]);
    expect(e.ids()).toEqual([shape]);
    e.reset();
    e.click([400, 400]);
    expect(e.ids()).toEqual([frame]);
    e.click([800, 700]);
    expect(e.ids()).toEqual([]);
  });

  it('selects a frame by its name above it', () => {
    const e = editor();
    const frame = e.draw('frame', [100, 100], [500, 500]);
    e.reset();
    e.click([110, 90]);
    expect(e.ids()).toEqual([frame]);
  });

  it('goes through a group one level per double click and all the way with the modifier', () => {
    const e = editor();
    const a = e.draw('rectangle', [100, 100], [200, 200]);
    const b = e.draw('rectangle', [300, 100], [400, 200]);
    e.c.selection.set([a, b]);
    const group = e.c.commands.group()!;
    e.reset();
    e.click([150, 150]);
    expect(e.ids()).toEqual([group]);
    e.click([150, 150]);
    expect(e.ids()).toEqual([group]);
    e.click([150, 150], { clicks: 2 });
    expect(e.ids()).toEqual([a]);
    e.click([350, 150]);
    expect(e.ids()).toEqual([b]);
    e.reset();
    e.click([350, 150], { mod: true });
    expect(e.ids()).toEqual([b]);
  });

  it('adds and removes with Shift, and ignores locked and hidden layers', () => {
    const e = editor();
    const a = e.draw('rectangle', [100, 100], [200, 200]);
    const b = e.draw('ellipse', [300, 100], [400, 200]);
    e.reset();
    e.click([150, 150]);
    e.click([350, 150], { shift: true });
    expect(e.ids()).toEqual([a, b]);
    e.click([350, 150], { shift: true });
    expect(e.ids()).toEqual([a]);
    e.click([302, 102]);
    expect(e.ids()).toEqual([]);
    e.c.commands.setLocked([a], true);
    e.c.commands.setVisible([b], false);
    e.click([150, 150]);
    e.click([350, 150]);
    expect(e.ids()).toEqual([]);
  });

  it('selects by dragging over an empty part of the canvas', () => {
    const e = editor();
    const a = e.draw('rectangle', [100, 100], [200, 200]);
    e.draw('rectangle', [600, 100], [700, 200]);
    const frame = e.draw('frame', [100, 300], [500, 600]);
    const inside = e.draw('rectangle', [120, 320], [160, 360]);
    e.reset();
    e.drag([50, 50], [300, 400], {}, false);
    expect(e.ids()).toEqual([a, inside]);
    expect(e.c.marquee).toEqual({ x: 50, y: 50, width: 250, height: 350 });
    e.c.pointerUp({ x: 300, y: 400 });
    expect(e.c.marquee).toBeUndefined();
    e.drag([50, 250], [550, 650]);
    expect(e.ids()).toEqual([frame]);
    expect(e.nodes()).toBe(4);
  });

  it('selects all layers next to the selection', () => {
    const e = editor();
    const frame = e.draw('frame', [100, 100], [500, 500]);
    const a = e.draw('rectangle', [120, 120], [160, 160]);
    const b = e.draw('rectangle', [220, 120], [260, 160]);
    const c = e.draw('rectangle', [600, 120], [660, 160]);
    e.c.keyDown({ key: 'a', metaKey: true });
    expect(e.ids()).toEqual([frame, c]);
    e.c.selection.set([a]);
    e.c.selectAll();
    expect(e.ids()).toEqual([a, b]);
    e.c.selectParent();
    expect(e.ids()).toEqual([frame]);
    e.c.selectChildren();
    expect(e.ids()).toEqual([a, b]);
  });

  describe('under a picture that is transparent in the middle', () => {
    const setup = () => {
      const e = editor();
      const button = e.draw('rectangle', [200, 200], [300, 300]);
      const glow = e.draw('rectangle', [100, 100], [500, 500]);
      const fills = [{ type: 'IMAGE', imageHash: 'glow', scaleMode: 'FILL' }] as never;
      e.c.commands.edit([glow], () => ({ fills }));
      const size = { width: 400, height: 400 };
      e.c.scene.alphaOf = () => ({
        ...size,
        at: (x, y) => (Math.min(x, y, 399 - x, 399 - y) < 40 ? 1 : 0),
      });
      e.reset();
      return { ...e, button, glow };
    };

    it('hovers, selects and opens what can be seen there', () => {
      const e = setup();
      const opened: string[] = [];
      e.c.openLayer = (each) => opened.push(each) > 0;
      e.c.pointerMove({ x: 250, y: 250 });
      expect(e.c.hover.value).toBe(e.button);
      e.click([250, 250]);
      expect(e.ids()).toEqual([e.button]);
      e.click([250, 250], { clicks: 2 });
      expect(opened).toEqual([e.button]);
      e.c.pointerMove({ x: 110, y: 250 });
      expect(e.c.hover.value).toBe(e.glow);
      e.click([110, 250]);
      expect(e.ids()).toEqual([e.glow]);
      e.reset();
      expect(e.c.contextTarget({ x: 250, y: 250 })).toBe('layer');
      expect(e.ids()).toEqual([e.button]);
      expect(e.c.contextTarget({ x: 400, y: 400 })).toBe('canvas');
    });

    it('still drags the picture anywhere in its box once it is selected', () => {
      const e = setup();
      e.c.selection.set([e.glow]);
      e.drag([250, 250], [270, 260]);
      expect(e.box(e.glow)).toEqual([120, 110, 400, 400]);
      expect(e.box(e.button)).toEqual([200, 200, 100, 100]);
      e.drag([420, 420], [400, 410]);
      expect(e.box(e.glow)).toEqual([100, 100, 400, 400]);
      expect(e.ids()).toEqual([e.glow]);
    });

    it('selects what is below with a click, also while the picture is selected', () => {
      const e = setup();
      e.c.selection.set([e.glow]);
      e.click([250, 250], { shift: true });
      expect(e.ids()).toEqual([e.glow, e.button]);
      e.c.selection.set([e.glow]);
      e.click([250, 250]);
      expect(e.ids()).toEqual([e.button]);
      e.c.selection.set([e.glow]);
      e.click([400, 400]);
      expect(e.ids()).toEqual([]);
    });

    it('opens what is below with a double click while their group is selected', () => {
      const e = setup();
      const opened: string[] = [];
      e.c.openLayer = (each) => opened.push(each) > 0;
      e.c.selection.set([e.button, e.glow]);
      e.c.commands.group();
      e.click([250, 250]);
      e.click([250, 250], { clicks: 2 });
      expect(e.ids()).toEqual([e.button]);
      e.click([250, 250]);
      e.click([250, 250], { clicks: 2 });
      expect(opened).toEqual([e.button]);
    });
  });

  it('opens the layer menu on a layer and the canvas menu elsewhere', () => {
    const e = editor();
    const a = e.draw('rectangle', [100, 100], [200, 200]);
    const b = e.draw('rectangle', [300, 100], [400, 200]);
    e.reset();
    expect(e.c.contextTarget({ x: 150, y: 150 })).toBe('layer');
    expect(e.ids()).toEqual([a]);
    e.c.selection.set([a, b]);
    expect(e.c.contextTarget({ x: 150, y: 150 })).toBe('layer');
    expect(e.ids()).toEqual([a, b]);
    expect(e.c.contextTarget({ x: 700, y: 700 })).toBe('canvas');
    expect(e.ids()).toEqual([]);
  });
});

describe('moving', () => {
  it('moves by the dragged distance at any zoom, as one undo step', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.c.camera.set({ zoom: 2 });
    e.drag([300, 300], [360, 340]);
    expect(e.box(id)).toEqual([130, 120, 100, 100]);
    e.c.commands.undo();
    expect(e.box(id)).toEqual([100, 100, 100, 100]);
  });

  it('keeps to one direction with Shift and copies with Option', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.drag([150, 150], [250, 170], { shift: true });
    expect(e.box(id)).toEqual([200, 100, 100, 100]);
    e.drag([250, 150], [450, 350], { alt: true });
    expect(e.nodes()).toBe(2);
    expect(e.box(id)).toEqual([200, 100, 100, 100]);
    expect(e.box(e.ids()[0]!)).toEqual([400, 300, 100, 100]);
  });

  it('changes the parent when dragged into and out of a frame, and back to the same place', () => {
    const e = editor();
    const frame = e.draw('frame', [100, 100], [400, 400]);
    const shape = e.draw('rectangle', [600, 100], [650, 150]);
    const other = e.draw('rectangle', [700, 100], [750, 150]);
    e.c.selection.set([shape]);
    e.drag([625, 125], [225, 225]);
    expect(e.node(shape).parentId).toBe(frame);
    expect(e.node(shape).properties.bounds).toMatchObject({ x: 100, y: 100 });
    expect(e.box(shape)).toEqual([200, 200, 50, 50]);
    e.drag([225, 225], [625, 125], {}, false);
    expect(e.node(shape).parentId).toBe(e.page);
    e.c.pointerMove({ x: 225, y: 225 });
    e.c.pointerUp({ x: 225, y: 225 });
    expect(e.node(shape).parentId).toBe(frame);
    e.c.commands.undo();
    expect(e.node(shape).parentId).toBe(frame);
    e.c.commands.undo();
    expect(e.store.getChildren(e.page)).toEqual([frame, shape, other]);
    expect(e.box(shape)).toEqual([600, 100, 50, 50]);
  });

  it('leaves layers of a group and locked layers where they belong', () => {
    const e = editor();
    e.draw('frame', [100, 100], [400, 400]);
    const a = e.draw('rectangle', [600, 100], [650, 150]);
    const b = e.draw('rectangle', [700, 100], [750, 150]);
    e.c.selection.set([a, b]);
    const group = e.c.commands.group()!;
    e.c.selection.set([a]);
    e.drag([625, 125], [225, 225]);
    expect(e.node(a).parentId).toBe(group);
    e.c.commands.setLocked([b], true);
    e.c.selection.set([b]);
    e.c.keyDown({ key: 'ArrowRight' });
    expect(e.box(b)).toEqual([700, 100, 50, 50]);
  });

  it('moves with the arrow keys, or the canvas when nothing is selected', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.c.keyDown({ key: 'ArrowRight' });
    e.c.keyDown({ key: 'ArrowUp', shiftKey: true });
    expect(e.box(id)).toEqual([101, 90, 100, 100]);
    e.reset();
    e.c.keyDown({ key: 'ArrowRight' });
    expect(e.c.camera.value.x).toBeGreaterThan(0);
  });
});

describe('handles', () => {
  it('resizes from a corner and an edge', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.drag([200, 200], [240, 230]);
    expect(e.box(id)).toEqual([100, 100, 140, 130]);
    e.drag([100, 160], [80, 300]);
    expect(e.box(id)).toEqual([80, 100, 160, 130]);
    expect(e.nodes()).toBe(1);
  });

  it('keeps the ratio with Shift or a locked ratio, and the centre with Option', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [300, 200]);
    e.drag([300, 200], [400, 200], { shift: true });
    expect(e.box(id)).toEqual([100, 100, 300, 150]);
    e.c.commands.undo();
    e.drag([300, 200], [320, 210], { alt: true });
    expect(e.box(id)).toEqual([80, 90, 240, 120]);
    e.c.commands.undo();
    e.c.toggleRatioLock();
    e.drag([300, 150], [500, 150]);
    expect(e.box(id)).toEqual([100, 50, 400, 200]);
  });

  it('turns a layer over when it is dragged past the other side, and back', () => {
    const e = editor();
    const id = e.draw('star', [200, 100], [300, 200]);
    e.drag([300, 200], [150, 200], {}, false);
    expect(e.box(id)).toEqual([150, 100, 50, 100]);
    expect(e.node(id).properties.transform.matrix[0]).toBe(-1);
    e.c.pointerMove({ x: 320, y: 200 });
    e.c.pointerUp({ x: 320, y: 200 });
    expect(e.box(id)).toEqual([200, 100, 120, 100]);
    expect(e.node(id).properties.transform.matrix[0]).toBe(1);
  });

  it('resizes a rotated layer along its own sides', () => {
    const e = editor();
    const id = e.draw('rectangle', [200, 200], [400, 300]);
    e.c.commands.rotate(id, 90);
    // Turned by 90 degrees it covers x 250..350 and y 150..350.
    e.drag([300, 350], [300, 400]);
    expect(e.node(id).properties.bounds).toMatchObject({ width: 250, height: 100 });
    expect(e.box(id)).toEqual([250, 150, 100, 250]);
  });

  it('resizes several layers together', () => {
    const e = editor();
    const a = e.draw('rectangle', [100, 100], [200, 200]);
    const b = e.draw('rectangle', [300, 300], [400, 400]);
    e.c.selection.set([a, b]);
    e.drag([400, 400], [700, 550]);
    expect(e.box(a)).toEqual([100, 100, 200, 150]);
    expect(e.box(b)).toEqual([500, 400, 200, 150]);
  });

  it('scales strokes, corners and contents only with the Scale tool', () => {
    const e = editor();
    const frame = e.draw('frame', [100, 100], [300, 300]);
    const child = e.draw('rectangle', [150, 150], [200, 200]);
    e.c.commands.edit([child], () => ({ cornerRadius: 5 }));
    e.c.selection.set([frame]);
    e.drag([300, 300], [400, 400]);
    expect(e.box(child)).toEqual([150, 150, 50, 50]);
    e.c.commands.undo();
    e.c.setTool('scale');
    e.drag([300, 300], [500, 500]);
    expect(e.box(frame)).toEqual([100, 100, 400, 400]);
    expect(e.box(child)).toEqual([200, 200, 100, 100]);
    expect(e.node(child).properties.cornerRadius).toBe(10);
    expect(e.c.activeTool).toBe('scale');
  });

  it('treats a click next to a corner as a click on whatever is there', () => {
    const e = editor();
    const other = e.draw('rectangle', [205, 205], [300, 300]);
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.click([210, 210], { shift: true });
    expect(e.ids()).toEqual([id, other]);
    e.reset();
    e.click([150, 150]);
    e.click([210, 210]);
    expect(e.ids()).toEqual([other]);
    e.reset();
    e.click([150, 150]);
    e.click([90, 90]);
    expect(e.ids()).toEqual([]);
  });

  it('rotates from just outside a corner, in steps of 15 degrees with Shift', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.drag([212, 212], [150, 240]);
    const { rotation } = e.node(id).properties.transform;
    expect(rotation).toBe(45);
    expect(e.node(id).properties.bounds).toMatchObject({ width: 100, height: 100 });
    e.c.commands.rotate(id, 0);
    e.drag([212, 212], [170, 240], { shift: true });
    expect(e.node(id).properties.transform.rotation).toBe(30);
  });

  it('moves one end of a line', () => {
    const e = editor();
    const id = e.draw('arrow', [100, 100], [300, 100]);
    e.drag([300, 100], [200, 50]);
    expect(e.node(id).properties).toMatchObject({
      bounds: { x: 100, y: 50, width: 100, height: 50 },
      points: [{ x: 0, y: 50 }, { x: 100, y: 0 }],
    });
    e.drag([100, 100], [190, 200], { shift: true });
    // From the fixed end at (200, 50) to (190, 200) the nearest step is straight down.
    expect(e.node(id).properties.bounds).toMatchObject({ x: 200, width: 0 });
  });

  it('takes a cancelled resize back', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.drag([200, 200], [240, 230], {}, false);
    e.c.escape();
    expect(e.box(id)).toEqual([100, 100, 100, 100]);
    expect(e.ids()).toEqual([id]);
  });
});

describe('a layer that stands for something else', () => {
  it('can be moved, but has no handles when it is fixed', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    e.c.isFixed = (each) => each === id;
    expect(e.c.overlay().some(({ kind }) => kind === 'handle')).toBe(false);
    e.drag([200, 200], [260, 260]);
    expect(e.box(id)).toEqual([100, 100, 100, 100]);
    e.drag([150, 150], [160, 170]);
    expect(e.box(id)).toEqual([110, 120, 100, 100]);
    const isEnabled = (action: string) =>
      ACTIONS.find((each) => each.id === action)!.isEnabled!(e.c);
    expect(['rotate-90', 'flip-horizontal', 'duplicate'].map(isEnabled)).toEqual([
      ...[false, false, true],
    ]);
  });

  it('opens in its own way with a double click and with Enter', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 200]);
    const opened: string[] = [];
    e.c.openLayer = (each) => opened.push(each) > 0;
    e.click([150, 150], { clicks: 2 });
    e.c.enterSelection();
    expect(opened).toEqual([id, id]);
    expect(e.c.vectorEditing).toBeUndefined();
  });
});

describe('keeping a tool after use', () => {
  const REPEATING = TOOL_REGISTRY.filter(({ canRepeat }) => canRepeat).map(({ id }) => id);
  const drawThree = (e: ReturnType<typeof editor>) => {
    // Each one starts on top of the one before.
    const places: At[] = [
      [100, 100],
      [150, 150],
      [200, 200],
    ];
    return places.map(([x, y]) => {
      e.drag([x, y], [x + 100, y + 100]);
      return e.ids()[0]!;
    });
  };

  it('is meant for the tools that draw one layer after another', () => {
    expect(REPEATING).toEqual([
      ...['frame', 'section', 'rectangle', 'line', 'arrow', 'ellipse', 'polygon', 'star'],
      'pencil',
    ]);
  });

  it.each(REPEATING)('draws three with %s when the setting is on, one undo step each', (tool) => {
    const e = editor();
    e.c.changeSettings({ keepTool: true });
    e.c.setTool(tool);
    const ids = drawThree(e);
    expect(new Set(ids).size).toBe(3);
    expect(e.c.activeTool).toBe(tool);
    expect(e.ids()).toEqual([ids[2]]);
    // Nothing that was there has moved.
    expect(e.box(ids[0]!).slice(0, 2)).toEqual([100, 100]);
    for (const left of [2, 1, 0]) {
      e.c.commands.undo();
      expect(e.nodes()).toBe(left);
    }
    expect(e.c.activeTool).toBe(tool);
  });

  it.each(REPEATING)('draws three with %s after locking it, whatever the setting', (tool) => {
    const e = editor();
    e.c.lockTool(tool);
    drawThree(e);
    expect(e.nodes()).toBe(3);
    expect([e.c.activeTool, e.c.lockedTool.value]).toEqual([tool, tool]);
  });

  it('ends with another tool, V or Esc', () => {
    const e = editor();
    e.c.lockTool('rectangle');
    e.c.setTool('rectangle');
    expect(e.c.lockedTool.value).toBe('rectangle');
    e.c.setTool('ellipse');
    expect(e.c.lockedTool.value).toBeUndefined();
    e.drag([100, 100], [200, 200]);
    expect(e.c.activeTool).toBe('move');
    for (const key of ['v', 'Escape']) {
      e.c.lockTool('rectangle');
      e.drag([300, 100], [400, 200]);
      const [drawn] = e.ids();
      e.c.keyDown({ key });
      expect([e.c.activeTool, e.c.lockedTool.value]).toEqual(['move', undefined]);
      expect(e.ids()).toEqual([drawn]);
    }
    // What was locked before is not locked when it is chosen again.
    e.draw('rectangle', [500, 100], [600, 200]);
    expect(e.c.activeTool).toBe('move');
  });

  it('gives up a running drag before the tool', () => {
    const e = editor();
    e.c.lockTool('rectangle');
    e.drag([100, 100], [200, 200], {}, false);
    e.c.keyDown({ key: 'Escape' });
    expect([e.nodes(), e.c.activeTool]).toEqual([0, 'rectangle']);
    e.c.keyDown({ key: 'Escape' });
    expect(e.c.activeTool).toBe('move');
  });

  it('leaves text, comments and the pen as they are', () => {
    const e = editor();
    e.c.changeSettings({ keepTool: true });
    e.draw('text', [100, 100], [200, 200]);
    expect(e.c.activeTool).toBe('move');
    for (const tool of ['text', 'comment', 'pen', 'hand'] as const) {
      e.c.lockTool(tool);
      expect([e.c.activeTool, e.c.lockedTool.value]).toEqual([tool, undefined]);
    }
  });

  it('shows no handles that would draw instead of resizing', () => {
    const e = editor();
    const handles = () => e.c.overlay().filter(({ kind }) => kind === 'handle').length;
    e.c.lockTool('rectangle');
    e.drag([100, 100], [200, 200]);
    expect(handles()).toBe(0);
    e.c.setTool('move');
    expect(handles()).toBe(4);
  });
});

describe('view', () => {
  it('zooms around the pointer and moves with the wheel', () => {
    const e = editor();
    const under = e.c.camera.screenToWorld({ x: 300, y: 200 });
    e.c.wheel({ x: 300, y: 200, deltaX: 0, deltaY: -40, mod: true });
    expect(e.c.camera.value.zoom).toBeGreaterThan(1);
    expect(e.c.camera.screenToWorld({ x: 300, y: 200 }).x).toBeCloseTo(under.x);
    const { x } = e.c.camera.value;
    e.c.wheel({ x: 0, y: 0, deltaX: 30, deltaY: 0 });
    expect(e.c.camera.value.x).toBeGreaterThan(x);
  });

  it('zooms gently for a notch of a mouse wheel and follows the fingers when pinching', () => {
    const zoomAfter = (deltaY: number, isPinch: boolean) => {
      const e = editor();
      e.c.wheel({ x: 300, y: 200, deltaX: 0, deltaY, mod: true, isPinch });
      return e.c.camera.value.zoom;
    };
    expect(zoomAfter(-120, false)).toBeCloseTo(1.16, 2);
    expect(zoomAfter(-1000, false)).toBeCloseTo(1.16, 2);
    expect(zoomAfter(-1000, true)).toBeCloseTo(1.16, 2);
    expect(zoomAfter(-10, true)).toBeCloseTo(1.08, 2);
    expect(zoomAfter(-10, false)).toBeCloseTo(1.015, 3);
    expect(zoomAfter(120, false) * zoomAfter(-120, false)).toBeCloseTo(1, 5);
  });

  it('pans with the hand tool, the space bar and the middle button without touching layers', () => {
    const e = editor();
    e.draw('rectangle', [100, 100], [200, 200]);
    const before = JSON.stringify(e.store.toJSON());
    e.c.setTool('hand');
    e.drag([150, 150], [250, 150]);
    expect(e.c.camera.value.x).toBe(-100);
    e.c.setTool('move');
    e.c.holdSpace(true);
    e.drag([150, 150], [250, 150]);
    e.c.holdSpace(false);
    e.drag([150, 150], [250, 150], { button: 1 });
    expect(e.c.camera.value.x).toBe(-300);
    expect(JSON.stringify(e.store.toJSON())).toBe(before);
  });

  it('steps through round zoom levels and fits the content', () => {
    const e = editor();
    e.c.zoomStep(1);
    expect(e.c.camera.value.zoom).toBe(1.5);
    e.c.zoomTo(1);
    e.c.zoomStep(-1);
    expect(e.c.camera.value.zoom).toBe(0.75);
    e.c.zoomTo(1);
    const id = e.draw('rectangle', [0, 0], [900, 700]);
    e.c.commands.resize(id, 4000, 1000);
    e.c.zoomToFit();
    const shown = e.c.visibleArea();
    expect(shown.x).toBeLessThan(e.box(id)[0]!);
    expect(shown.x + shown.width).toBeGreaterThan(4000);
  });
});

describe('opening a file', () => {
  const open = (x: number, width: number) => {
    const store = new DocumentStore();
    const page = store.createNode('PAGE', undefined, { name: 'Page 1' });
    store.createNode('FRAME', page, { bounds: { x, y: 100, width, height: 300 } });
    const c = new EditorController(store, { mac: true });
    c.resizeView({ width: 1000, height: 800 });
    return c;
  };

  it('starts at the origin when everything is in view, so people begin at the same place', () => {
    expect(open(160, 500).camera.value).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('brings content into view that is far away or too large', () => {
    for (const c of [open(5000, 500), open(-200, 500), open(100, 4000)]) {
      const shown = c.visibleArea();
      const { x, width } = c.scene.getNode(c.scene.topLevel()[0]!)!.bounds;
      expect(shown.x).toBeLessThanOrEqual(x);
      expect(shown.x + shown.width).toBeGreaterThanOrEqual(x + width);
    }
  });
});

describe('pages', () => {
  it('shows one page at a time and remembers where each was', () => {
    const e = editor();
    const shape = e.draw('rectangle', [100, 100], [200, 200]);
    e.c.camera.set({ x: 50, y: 60, zoom: 2 });
    const second = e.c.commands.addPage();
    e.c.setPage(second);
    expect(e.ids()).toEqual([]);
    expect(e.c.scene.topLevel()).toEqual([]);
    const other = e.draw('ellipse', [100, 100], [200, 200]);
    expect(e.store.parentOf(other)).toBe(second);
    e.c.stepPage(-1);
    expect(e.c.scene.topLevel()).toEqual([shape]);
    expect(e.c.camera.value).toEqual({ x: 50, y: 60, zoom: 2 });
  });

  it('leaves a page that someone deletes', () => {
    const e = editor();
    const second = e.c.commands.addPage();
    e.c.setPage(second);
    e.store.transact('elsewhere', (store) => store.deleteNode(second));
    e.c.refresh();
    expect(e.c.pageId).toBe(e.page);
  });

  it('selects the original again when a duplicate is undone', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [300, 300]);
    const [copy] = e.c.commands.duplicate();
    expect(e.c.selection.value.nodeIds).toEqual([copy]);
    e.c.commands.undo();
    expect(e.c.selection.value.nodeIds).toEqual([id]);
  });

  it('goes back to the page where the undone change was', () => {
    const e = editor();
    const shape = e.draw('rectangle', [100, 100], [200, 200]);
    e.c.commands.delete();
    const second = e.c.commands.addPage();
    e.c.setPage(second);
    e.c.commands.undo();
    e.c.commands.undo();
    expect(e.c.pageId).toBe(e.page);
    expect(e.ids()).toEqual([shape]);
  });
});

describe('overlay', () => {
  const kinds = (items: OverlayItem[]) => items.map((item) => item.kind);

  it('shows handles and the size for one layer, and ends for a line', () => {
    const e = editor();
    e.draw('rectangle', [100, 100], [200, 150]);
    expect(kinds(e.c.overlay())).toEqual(['outline', 'handle', 'handle', 'handle', 'handle', 'label']);
    expect(e.c.overlay().at(-1)).toMatchObject({ text: '100 × 50' });
    e.draw('line', [300, 100], [400, 150]);
    expect(kinds(e.c.overlay())).toEqual(['path', 'handle', 'handle', 'label']);
  });

  it('names frames above their top left corner', () => {
    const e = editor();
    e.draw('frame', [100, 100], [300, 300]);
    e.reset();
    const [label] = e.c.overlay();
    expect(label).toMatchObject({ kind: 'label', text: 'Frame', position: { x: 100 } });
    expect((label as { position: { y: number } }).position.y).toBeGreaterThanOrEqual(78);
    expect((label as { position: { y: number } }).position.y).toBeLessThan(90);
  });

  it('shows what others do on this page, but never the own pointer', () => {
    const e = editor();
    const id = e.draw('rectangle', [100, 100], [200, 150]);
    e.reset();
    e.c.presence.connect({ id: 'me', name: 'Me' }, () => undefined);
    const say = (client: string, state: object) =>
      e.c.presence.receive(client, new TextEncoder().encode(JSON.stringify(state)));
    const state = { pageId: e.page, cursor: { x: 10, y: 20 }, selection: [id] };
    say('1', { ...state, user: { id: 'me', name: 'Me' } });
    expect(e.c.overlay()).toEqual([]);
    say('2', { ...state, user: { id: 'you', name: 'You' } });
    expect(kinds(e.c.overlay())).toEqual(['outline', 'label', 'cursor']);
    say('2', { ...state, pageId: 'other', user: { id: 'you', name: 'You' } });
    expect(e.c.overlay()).toEqual([]);
    say('2', { ...state, user: { id: 'you', name: 'You' } });
    e.c.changeSettings({ showCursors: false });
    expect(kinds(e.c.overlay())).toEqual(['outline', 'label']);
    e.c.presence.leave('2');
    expect(e.c.overlay()).toEqual([]);
  });
});

describe('presence', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('sends the pointer at most 20 times a second and always the last position', () => {
    const presence = new Presence();
    const sent: { cursor: { x: number } | null }[] = [];
    presence.connect({ id: 'a', name: 'A' }, (data) =>
      sent.push(JSON.parse(new TextDecoder().decode(data)) as (typeof sent)[number]),
    );
    sent.length = 0;
    for (let time = 0; time < 1000; time += 5) {
      presence.update({ cursor: { x: time, y: 0 } });
      vi.advanceTimersByTime(5);
    }
    expect(sent.length).toBeGreaterThan(15);
    expect(sent.length).toBeLessThanOrEqual(20);
    vi.advanceTimersByTime(100);
    expect(sent.at(-1)!.cursor!.x).toBe(995);
  });

  it('lists every person once and forgets who leaves', () => {
    const presence = new Presence();
    presence.connect({ id: 'a', name: 'A' }, () => undefined);
    const hello = (client: string, id: string) =>
      presence.receive(client, new TextEncoder().encode(JSON.stringify({ user: { id, name: id } })));
    hello('1', 'b');
    hello('2', 'b');
    hello('3', 'a');
    expect(presence.people.value.map(({ id, isSelf }) => [id, isSelf])).toEqual([['a', true], ['b', false]]);
    presence.leave('1');
    expect(presence.people.value).toHaveLength(2);
    presence.leave('2');
    expect(presence.people.value).toHaveLength(1);
    presence.receive('4', new TextEncoder().encode('not json'));
    expect(presence.people.value).toHaveLength(1);
  });

  it('gives up to seven people different colours, the same for everyone', () => {
    const users = Array.from({ length: 7 }, (_, index) => `user-${index}`);
    const colors = assignColors(users);
    expect(new Set(colors.values()).size).toBe(7);
    expect(assignColors([...users].reverse())).toEqual(colors);
  });
});

describe('shortcuts', () => {
  const event = (keys: string) => {
    const key = keys.replace(/^[⌘⇧⌥⌃]+(?=.)/u, '');
    const names: Record<string, string> = {
      '⌫': 'Backspace', Esc: 'Escape', 'Page Up': 'PageUp', 'Page Down': 'PageDown', '–': '-', '↑': 'ArrowUp', '↓': 'ArrowDown',
    };
    const letter = /^[A-Z]$/.test(key);
    const digit = /^\d$/.test(key);
    return {
      key: names[key] ?? (letter && !keys.includes('⇧') ? key.toLowerCase() : key),
      code: letter ? `Key${key}` : digit ? `Digit${key}` : key === '?' ? 'Slash' : '',
      metaKey: keys.includes('⌘'),
      shiftKey: keys.includes('⇧'),
      altKey: keys.includes('⌥'),
      ctrlKey: keys.includes('⌃'),
    };
  };

  it('has one action for every combination, and the sheet shows what the keyboard does', () => {
    const all = ACTIONS.flatMap(({ id, keys }) => keys.map((key) => [id, key] as const));
    for (const [id, keys] of all) {
      const matching = ACTIONS.filter((a) => a.keys.some((k) => matchesKeys(k, event(keys), { mac: true })));
      expect(matching.map((action) => action.id), keys).toEqual([id]);
    }
    for (const action of ACTIONS.filter(({ keys }) => keys.length > 0))
      expect(SHORTCUT_REGISTRY).toContainEqual(
        expect.objectContaining({ id: action.id, label: action.label, keys: action.keys[0] }),
      );
  });

  it('recognises keys that type something else with Option, Shift or another keyboard', () => {
    const mac = { mac: true };
    expect(matchesKeys('⌥A', { key: 'å', code: 'KeyA', altKey: true }, mac)).toBe(true);
    expect(matchesKeys('⇧1', { key: '!', code: 'Digit1', shiftKey: true }, mac)).toBe(true);
    expect(matchesKeys('⌘+', { key: '+', code: 'Equal', metaKey: true, shiftKey: true }, mac)).toBe(true);
    expect(matchesKeys('A', { key: 'a', code: 'KeyQ' }, mac)).toBe(true);
    expect(matchesKeys('A', { key: 'a', code: 'KeyQ' }, { ...mac, layout: 'position' })).toBe(false);
    expect(matchesKeys('R', { key: 'к', code: 'KeyR' }, mac)).toBe(true);
    expect(matchesKeys('K', { key: 'k', metaKey: true }, mac)).toBe(false);
  });

  it('uses Ctrl outside macOS', () => {
    expect(matchesKeys('⌘Z', { key: 'z', ctrlKey: true }, { mac: false })).toBe(true);
    expect(matchesKeys('⌘Z', { key: 'z', ctrlKey: true }, { mac: true })).toBe(false);
    expect(formatKeys('⇧⌘H', false)).toBe('Shift+Ctrl+H');
    expect(formatKeys('⌘ + click', false)).toBe('Ctrl + click');
    expect(formatKeys('⇧⌘H', true)).toBe('⇧⌘H');
  });

  it('opens the palette through the app without choosing Scale', () => {
    const e = editor();
    let opened = 0;
    e.c.host.actions = () => (opened += 1);
    expect(e.c.keyDown({ key: 'k', metaKey: true })).toBe(true);
    expect(opened).toBe(1);
    expect(e.c.activeTool).toBe('move');
    e.c.keyDown({ key: 'k' });
    expect(e.c.activeTool).toBe('scale');
  });

  it('does not repeat switches while a key is held down', () => {
    const e = editor();
    const id = e.draw('rectangle', [0, 0], [50, 50]);
    e.c.keyDown({ key: 'h', metaKey: true, shiftKey: true });
    e.c.keyDown({ key: 'h', metaKey: true, shiftKey: true, repeat: true });
    expect(e.node(id).properties.visible).toBe(false);
  });
});
