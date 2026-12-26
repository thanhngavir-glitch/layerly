import { beforeEach, describe, expect, it } from 'vitest';
import { DocumentStore } from '@design-studio/document';
import type { NodeProperties, NodeType } from '@design-studio/document';
import { SceneGraph } from './index.js';

const solid = (r = 0, g = 0, b = 0) => [
  { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL' },
];
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

let store: DocumentStore;
let scene: SceneGraph;
let page: string;
function add(type: NodeType, parent: string, props: Partial<NodeProperties>): string {
  let id = '';
  store.transact('add', (current) => {
    id = current.createNode(type, parent, { fills: solid(), ...props } as Partial<NodeProperties>);
  });
  return id;
}
const set = (id: string, key: keyof NodeProperties, value: unknown) =>
  store.transact('set', (current) => current.setProperty(id, key, value));

beforeEach(() => {
  store = new DocumentStore();
  page = '';
  store.transact('page', (current) => {
    page = current.createNode('PAGE');
  });
  scene = new SceneGraph(store);
  scene.setPage(page);
});

describe('what is drawn', () => {
  it('paints in document order, parents before children', () => {
    const back = add('FRAME', page, {});
    const child = add('RECTANGLE', back, {});
    const front = add('RECTANGLE', page, {});
    expect(scene.rebuild().order).toEqual([back, child, front]);
    store.transact('move', (current) => current.moveNode(front, page, 0));
    expect(scene.rebuild().order).toEqual([front, back, child]);
  });
  it('shows only the current page', () => {
    const here = add('RECTANGLE', page, {});
    let other = '';
    store.transact('page', (current) => {
      other = current.createNode('PAGE');
    });
    const there = add('RECTANGLE', other, {});
    expect(scene.rebuild().order).toEqual([here]);
    scene.setPage(other);
    const diff = scene.rebuild();
    expect(diff.remove).toEqual([here]);
    expect(diff.order).toEqual([there]);
  });
  it('removes a hidden container together with its children and brings them back', () => {
    const frame = add('FRAME', page, {});
    const child = add('RECTANGLE', frame, {});
    scene.rebuild();
    set(frame, 'visible', false);
    expect(scene.rebuild().remove.sort()).toEqual([frame, child].sort());
    set(frame, 'visible', true);
    expect(scene.rebuild().upsert.map((node) => node.id).sort()).toEqual([frame, child].sort());
  });
  it('leaves out paints that are switched off', () => {
    const id = add('RECTANGLE', page, { fills: [{ ...solid()[0]!, visible: false }] as never });
    const node = scene.rebuild().upsert.find((item) => item.id === id)!;
    expect(node.fills).toEqual([]);
  });
  it('clips by every clipping ancestor, not only the nearest one', () => {
    const outer = add('FRAME', page, { bounds: box(0, 0, 50, 50), clipContent: true });
    const inner = add('FRAME', outer, { bounds: box(20, 20, 100, 100), clipContent: true });
    const leaf = add('RECTANGLE', inner, { bounds: box(0, 0, 80, 80) });
    const nodes = scene.rebuild().upsert;
    const scopes = (id: string) => nodes.find((node) => node.id === id)!.scopes;
    expect(scopes(outer)).toHaveLength(0);
    expect(scopes(leaf).map((scope) => scope.kind)).toEqual(['clip', 'clip']);
    expect(scene.hitTest({ x: 40, y: 40 })).toBe(leaf);
    expect(scene.hitTest({ x: 60, y: 60 })).toBeUndefined();
  });
});

describe('transforms', () => {
  it('rotates about the centre of the node', () => {
    const id = add('RECTANGLE', page, {
      bounds: box(100, 100, 100, 20),
      transform: { matrix: [1, 0, 0, 1, 0, 0], rotation: 90, x: 0, y: 0 },
    });
    scene.rebuild();
    const { bounds } = scene.getNode(id)!;
    expect(bounds.x).toBeCloseTo(140);
    expect(bounds.y).toBeCloseTo(60);
    expect(bounds.width).toBeCloseTo(20);
    expect(bounds.height).toBeCloseTo(100);
  });
  it('mirrors an arrow so its head moves to the other end', () => {
    const id = add('LINE', page, {
      bounds: box(0, 0, 100, 0),
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      strokes: [{ paints: solid(), weight: 2, cap: 'ARROW_LINES' }] as never,
      transform: { matrix: [-1, 0, 0, 1, 0, 0], rotation: 0, x: 0, y: 0 },
    });
    scene.rebuild();
    const [a, , , , e] = scene.getNode(id)!.transform;
    expect(a * 100 + e).toBeCloseTo(0);
  });
  it('fits a group around its children as they move', () => {
    const group = add('GROUP', page, { bounds: box(10, 10, 100, 100) });
    const child = add('RECTANGLE', group, { bounds: box(0, 0, 40, 40) });
    add('RECTANGLE', group, { bounds: box(60, 60, 40, 40) });
    scene.rebuild();
    expect(scene.getNode(group)!.bounds).toEqual(box(10, 10, 100, 100));
    set(child, 'bounds', box(-20, 0, 40, 40));
    scene.rebuild();
    expect(scene.getNode(group)!.bounds).toEqual(box(-10, 10, 120, 100));
  });
});

describe('picking', () => {
  it('finds the topmost shape under the pointer', () => {
    add('RECTANGLE', page, { bounds: box(0, 0, 100, 100) });
    const top = add('RECTANGLE', page, { bounds: box(50, 50, 100, 100) });
    scene.rebuild();
    expect(scene.hitTest({ x: 75, y: 75 })).toBe(top);
  });
  it('ignores the empty corners of an ellipse, a polygon and a star', () => {
    for (const type of ['ELLIPSE', 'POLYGON', 'STAR'] as const) {
      const id = add(type, page, { bounds: box(0, 0, 100, 100), sides: type === 'POLYGON' ? 3 : 5 });
      scene.rebuild();
      expect(scene.hitTest({ x: 50, y: 50 })).toBe(id);
      expect(scene.hitTest({ x: 4, y: 4 })).toBeUndefined();
      store.transact('delete', (current) => current.deleteNode(id));
    }
  });
  it('picks a line within a tolerance that shrinks as the view zooms in', () => {
    const id = add('LINE', page, {
      bounds: box(0, 0, 100, 0),
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      fills: [],
      strokes: [{ paints: solid(), weight: 1 }] as never,
    });
    scene.rebuild();
    expect(scene.hitTest({ x: 50, y: 4 }, { tolerance: 4 })).toBe(id);
    expect(scene.hitTest({ x: 50, y: 4 }, { tolerance: 1 })).toBeUndefined();
  });
  it('sees through locked layers and locked parents', () => {
    const below = add('RECTANGLE', page, { bounds: box(0, 0, 100, 100) });
    const frame = add('FRAME', page, { bounds: box(0, 0, 100, 100), locked: true });
    add('RECTANGLE', frame, { bounds: box(0, 0, 100, 100) });
    scene.rebuild();
    expect(scene.hitTest({ x: 10, y: 10 })).toBe(below);
  });
  it('picks an unfilled shape only on its outline', () => {
    const id = add('RECTANGLE', page, {
      bounds: box(0, 0, 100, 100),
      fills: [],
      strokes: [{ paints: solid(), weight: 1 }] as never,
    });
    scene.rebuild();
    expect(scene.hitTest({ x: 50, y: 50 }, { tolerance: 4 })).toBeUndefined();
    expect(scene.hitTest({ x: 1, y: 50 }, { tolerance: 4 })).toBe(id);
  });
  describe('pictures', () => {
    /** Transparent, but for the ten pixels at each side. */
    const ring = (x: number, y: number) => (Math.min(x, y, 99 - x, 99 - y) < 10 ? 1 : 0);
    const picture = (more: object = {}) =>
      [{ type: 'IMAGE', imageHash: 'ring', scaleMode: 'FILL', ...more }] as never;
    let below: string;
    beforeEach(() => {
      below = add('RECTANGLE', page, { bounds: box(0, 0, 400, 400) });
      scene.alphaOf = (hash) =>
        hash === 'ring' ? { width: 100, height: 100, at: ring } : undefined;
    });

    it('are looked through where they are transparent', () => {
      const id = add('RECTANGLE', page, { bounds: box(0, 0, 200, 200), fills: picture() });
      scene.rebuild();
      expect(scene.hitTest({ x: 10, y: 100 })).toBe(id);
      expect(scene.hitTest({ x: 30, y: 100 })).toBe(below);
      // Next to a pixel is close enough, as it is with lines.
      expect(scene.hitTest({ x: 23, y: 100 }, { tolerance: 4 })).toBe(id);
      expect(scene.hitTest({ x: 30, y: 100 }, { tolerance: 4 })).toBe(below);
    });
    it('count as solid until it is known how they look', () => {
      const id = add('RECTANGLE', page, {
        ...{ bounds: box(0, 0, 200, 200), fills: picture({ imageHash: 'other' }) },
      });
      scene.rebuild();
      expect(scene.hitTest({ x: 100, y: 100 })).toBe(id);
    });
    it('hide nothing when they are faint, and everything together with a colour', () => {
      let alpha = 0.03;
      scene.alphaOf = () => ({ width: 100, height: 100, at: () => alpha });
      const id = add('RECTANGLE', page, { bounds: box(0, 0, 200, 200), fills: picture() });
      scene.rebuild();
      expect(scene.hitTest({ x: 100, y: 100 })).toBe(below);
      alpha = 0.3;
      expect(scene.hitTest({ x: 100, y: 100 })).toBe(id);
      alpha = 0;
      set(id, 'fills', [...solid(), ...(picture() as object[])]);
      scene.rebuild();
      expect(scene.hitTest({ x: 100, y: 100 })).toBe(id);
    });
    it('are looked at where they are painted: repeated, fitted, cropped, turned and mirrored', () => {
      const id = add('RECTANGLE', page, {
        ...{ bounds: box(0, 0, 200, 200), fills: picture({ scaleMode: 'TILE', scale: 0.5 }) },
      });
      const hits = (...points: [number, number][]) => {
        scene.rebuild();
        return points.map(([x, y]) => scene.hitTest({ x, y }) === id);
      };
      expect(hits([25, 25], [52, 25], [75, 75], [98, 75])).toEqual([false, true, false, true]);
      set(id, 'bounds', box(0, 0, 200, 100));
      set(id, 'fills', picture({ scaleMode: 'FIT' }));
      expect(hits([20, 50], [55, 50], [100, 50], [145, 50])).toEqual([false, true, false, true]);
      // The right half of the picture.
      set(id, 'fills', picture({ scaleMode: 'CROP', transform: [0.5, 0, 0, 1, 0.5, 0] }));
      expect(hits([5, 50], [190, 50])).toEqual([false, true]);
      set(id, 'transform', { matrix: [-1, 0, 0, 1, 0, 0], rotation: 0, x: 0, y: 0 });
      expect(hits([5, 50], [190, 50])).toEqual([true, false]);
      set(id, 'transform', { matrix: [1, 0, 0, 1, 0, 0], rotation: 90, x: 0, y: 0 });
      expect(hits([100, -40], [100, 145])).toEqual([false, true]);
    });
    it('count everywhere for the layers that are asked for, and those inside them', () => {
      const frame = add('FRAME', page, { bounds: box(0, 0, 200, 200), fills: [] });
      const id = add('RECTANGLE', frame, { bounds: box(0, 0, 200, 200), fills: picture() });
      const top = add('RECTANGLE', page, { bounds: box(0, 0, 200, 200), fills: picture() });
      scene.rebuild();
      const at = { x: 100, y: 100 };
      expect(scene.hitTest(at, { solid: new Set([id]) })).toBe(id);
      expect(scene.hitTest(at, { solid: new Set([frame]) })).toBe(id);
      expect(scene.hitTest(at, { solid: new Set([below]) })).toBe(below);
      expect(scene.hitTest({ x: 5, y: 5 }, { solid: new Set([id]) })).toBe(top);
    });
    it('are looked through quickly, also when there are hundreds', () => {
      store.transact('add', (current) => {
        for (let count = 0; count < 600; count += 1)
          current.createNode('RECTANGLE', page, { bounds: box(0, 0, 400, 400), fills: picture() });
      });
      scene.rebuild();
      let looks = 0;
      scene.alphaOf = () => ({ width: 4000, height: 4000, at: () => ((looks += 1), 0) });
      expect(scene.hitTest({ x: 200, y: 200 }, { tolerance: 4 })).toBe(below);
      // A few pixels of each, however large it is.
      expect(looks).toBeLessThanOrEqual(600 * 9);
    });
  });
  it('follows nodes that moved since the last query', () => {
    const id = add('RECTANGLE', page, { bounds: box(0, 0, 10, 10) });
    scene.rebuild();
    set(id, 'bounds', box(500, 500, 10, 10));
    scene.rebuild();
    expect(scene.hitTest({ x: 5, y: 5 })).toBeUndefined();
    expect(scene.hitTest({ x: 505, y: 505 })).toBe(id);
  });
});

describe('cutting layers out for a file', () => {
  const cutOut = (...ids: string[]) => {
    scene.rebuild();
    return scene.cutOut(ids)!;
  };
  const kinds = (ids: string[]) =>
    cutOut(...ids).nodes.map(({ scopes }) => scopes.map(({ kind }) => kind));

  it('leaves out the clip and the opacity of parents, but keeps its own', () => {
    const frame = add('FRAME', page, { bounds: box(10, 10, 50, 50), clipContent: true, opacity: 0.5 });
    const child = add('RECTANGLE', frame, { bounds: box(30, 30, 100, 100), opacity: 0.7 });
    expect(cutOut(child).area).toEqual(box(40, 40, 100, 100));
    expect(kinds([child])).toEqual([['opacity']]);
    expect(kinds([frame])).toEqual([['opacity'], ['opacity', 'clip', 'opacity']]);
  });
  it('is as large as a frame that clips, and grows with content that sticks out otherwise', () => {
    const frame = add('FRAME', page, { bounds: box(0, 0, 50, 50), clipContent: true });
    add('RECTANGLE', frame, { bounds: box(30, 30, 100, 100) });
    expect(cutOut(frame).area).toEqual(box(0, 0, 50, 50));
    set(frame, 'clipContent', false);
    expect(cutOut(frame).area).toEqual(box(0, 0, 130, 130));
  });
  it('has room for strokes', () => {
    const id = add('RECTANGLE', page, {
      bounds: box(10, 10, 20, 20),
      strokes: [{ paints: solid(), weight: 4, align: 'OUTSIDE' }] as never,
    });
    expect(cutOut(id).area).toEqual(box(6, 6, 28, 28));
  });
  it('follows pointed and cut corners, round ends and arrows', () => {
    const line = (change: object) => ({
      bounds: box(0, 0, 100, 0),
      strokes: [{ paints: solid(), weight: 10, align: 'CENTER', ...change }] as never,
    });
    const flat = add('LINE', page, line({}));
    expect(cutOut(flat).area).toEqual(box(0, -5, 100, 10));
    const round = add('LINE', page, line({ cap: 'ROUND' }));
    expect(cutOut(round).area).toEqual(box(-5, -5, 110, 10));
    const triangle = (join: string) =>
      add('POLYGON', page, {
        bounds: box(0, 0, 100, 100),
        sides: 3,
        strokes: [{ paints: solid(), weight: 10, align: 'OUTSIDE', join }] as never,
      });
    const top = (join: string) => cutOut(triangle(join)).area.y;
    // The tip of a corner is further away the more pointed the corner is.
    expect(top('MITER')).toBeCloseTo(-10 / Math.sin(Math.atan2(43.3, 75)), 0);
    expect(top('ROUND')).toBeCloseTo(-10, 0);
    expect(top('BEVEL')).toBeGreaterThan(-9);
  });
  it('takes several layers in the order in which they are drawn, and each only once', () => {
    const frame = add('FRAME', page, { bounds: box(0, 0, 50, 50) });
    const child = add('RECTANGLE', frame, { bounds: box(0, 0, 10, 10) });
    const front = add('RECTANGLE', page, { bounds: box(90, 0, 10, 10) });
    const { nodes, area } = cutOut(front, child, frame);
    expect(nodes.map(({ id }) => id)).toEqual([frame, child, front]);
    expect(area).toEqual(box(0, 0, 100, 50));
  });
  it('leaves out hidden layers and finds nothing in a hidden one', () => {
    const frame = add('FRAME', page, { bounds: box(0, 0, 50, 50) });
    const child = add('RECTANGLE', frame, { bounds: box(0, 0, 10, 10), visible: false });
    expect(cutOut(frame).nodes.map(({ id }) => id)).toEqual([frame]);
    expect(cutOut(child)).toBeUndefined();
  });
});
