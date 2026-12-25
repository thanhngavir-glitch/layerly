import { describe, expect, it } from 'vitest';
import { isSameArrangement, moveNodes, offsetBetween, placeNodes, topmost } from './arrange.js';
import { findNode, type PsdNode } from './manifest.js';
import { group, layer } from './test-nodes.js';

const ids = (...nodes: PsdNode[]) => new Set(nodes.map(({ id }) => id));
/** Names from back to front. What is clipped has a `^`. */
const outline = (nodes: readonly PsdNode[]): string =>
  nodes
    .map(({ name, clipped, children }) => {
      const inside = children ? `(${outline(children)})` : '';
      return `${clipped ? '^' : ''}${name}${inside}`;
    })
    .join(' ');
const at = (nodes: readonly PsdNode[], { id }: PsdNode) => findNode(nodes, id)!.node;

describe('moving', () => {
  it('takes along everything that belongs to a layer or a group', () => {
    const picture = { x: 5, y: 5, width: 4, height: 4, hash: 'mask', bytes: 1 };
    const inner = layer('inner', { shape: { ...picture, hash: 'shape' } });
    const outer = group('outer', [inner], { mask: { outside: 0, picture } });
    const other = layer('other');
    const moved = moveNodes([outer, other], ids(outer), { x: 3, y: -2 });
    expect(at(moved, outer)).toMatchObject({
      frame: { x: 3, y: -2 },
      mask: { outside: 0, picture: { x: 8, y: 3, hash: 'mask' } },
    });
    expect(at(moved, inner)).toMatchObject({
      frame: { x: 3, y: -2 },
      picture: { x: 3, y: -2, hash: 'inner' },
      shape: { x: 8, y: 3 },
    });
    expect(moved[1]).toBe(other);
  });

  it('moves a layer once when its group is selected as well', () => {
    const inner = layer('inner');
    const outer = group('outer', [inner]);
    const moved = moveNodes([outer], ids(outer, inner), { x: 10, y: 0 });
    expect(at(moved, inner).frame.x).toBe(10);
  });

  it('makes the groups around it larger, and leaves their mask where it is', () => {
    const picture = { x: 0, y: 0, width: 10, height: 10, hash: 'mask', bytes: 1 };
    const inner = layer('inner');
    const outer = group('outer', [layer('still'), inner], { mask: { outside: 0, picture } });
    const moved = moveNodes([outer], ids(inner), { x: 100, y: 20 });
    expect(at(moved, outer).frame).toEqual({ x: 0, y: 0, width: 110, height: 30 });
    expect(at(moved, outer).mask).toBe(outer.mask);
  });

  it('gives back the same nodes when nothing was moved', () => {
    const nodes = [group('g', [layer('a')])];
    expect(moveNodes(nodes, new Set([999]), { x: 1, y: 1 })).toBe(nodes);
    expect(moveNodes(nodes, ids(nodes[0]!), { x: 0, y: 0 })).toBe(nodes);
  });
});

describe('changing the order', () => {
  it('counts places from the back, also over what is moved itself', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => layer(name)) as PsdNode[];
    const nodes = [a!, b!, c!, d!];
    expect(outline(placeNodes(nodes, ids(a!), { index: 4 }))).toBe('b c d a');
    expect(outline(placeNodes(nodes, ids(d!), { index: 0 }))).toBe('d a b c');
    expect(outline(placeNodes(nodes, ids(a!, c!), { index: 4 }))).toBe('b d a c');
    expect(outline(placeNodes(nodes, ids(a!, d!), { index: 2 }))).toBe('b a d c');
    expect(placeNodes(nodes, ids(b!), { index: 1 })).toBe(nodes);
    expect(placeNodes(nodes, ids(b!), { index: 2 })).toBe(nodes);
  });

  it('puts layers into groups and takes them out, without moving their pixels', () => {
    const a = layer('a', { frame: { x: 50, y: 50, width: 10, height: 10 } });
    const inner = layer('inner');
    const g = group('g', [inner]);
    const inside = placeNodes([a, g], ids(a), { parentId: g.id, index: 1 });
    expect(outline(inside)).toBe('g(inner a)');
    expect(at(inside, g).frame).toEqual({ x: 0, y: 0, width: 60, height: 60 });
    expect(at(inside, a)).toBe(a);
    const outside = placeNodes(inside, ids(a, inner), { index: 0 });
    expect(outline(outside)).toBe('inner a g()');
    expect(at(outside, g).frame.width).toBe(0);
  });

  it('refuses to put a group into itself', () => {
    const inner = group('inner', []);
    const nodes = [group('outer', [inner]), layer('a')];
    expect(placeNodes(nodes, ids(nodes[0]!), { parentId: inner.id, index: 0 })).toBe(nodes);
    expect(placeNodes(nodes, ids(nodes[0]!), { parentId: nodes[0]!.id, index: 0 })).toBe(nodes);
  });

  describe('of clipped layers', () => {
    const make = () => {
      const base = layer('base');
      const one = layer('one', { clipped: true });
      const two = layer('two', { clipped: true });
      const top = layer('top');
      return { base, one, two, top, nodes: [base, one, two, top] };
    };

    it('takes them along with the layer they are clipped to', () => {
      const { base, nodes } = make();
      expect(outline(placeNodes(nodes, ids(base), { index: 4 }))).toBe('top base ^one ^two');
    });

    it('keeps them clipped while they stay on it, and releases them elsewhere', () => {
      const { one, two, nodes } = make();
      expect(outline(placeNodes(nodes, ids(one), { index: 3 }))).toBe('base ^two ^one top');
      expect(outline(placeNodes(nodes, ids(two), { index: 1 }))).toBe('base ^two ^one top');
      expect(outline(placeNodes(nodes, ids(one), { index: 4 }))).toBe('base ^two top one');
      expect(outline(placeNodes(nodes, ids(one), { index: 0 }))).toBe('one base ^two top');
      expect(outline(placeNodes(nodes, ids(one, two), { index: 0 }))).toBe('one two base top');
    });

    it('clips what is put between them, but not what lies in front of all', () => {
      const { top, nodes } = make();
      expect(outline(placeNodes(nodes, ids(top), { index: 2 }))).toBe('base ^one ^top ^two');
      expect(outline(placeNodes(nodes, ids(top), { index: 3 }))).toBe('base ^one ^two top');
    });

    it('never clips a layer that has others clipped to it', () => {
      const { nodes } = make();
      const other = [layer('other'), layer('three', { clipped: true })];
      const all = [...nodes, ...other];
      expect(outline(placeNodes(all, ids(other[0]!), { index: 1 }))).toBe(
        'base ^one ^two other ^three top',
      );
    });
  });
});

describe('comparing', () => {
  it('finds out how far a group was moved as a whole', () => {
    const [a, b] = [layer('a'), layer('b')];
    const g = group('g', [a, b]);
    const moved = moveNodes([g], ids(g), { x: 7, y: 9 });
    expect(offsetBetween([g], moved)).toEqual({ x: 7, y: 9 });
    expect(offsetBetween([g], moveNodes(moved, ids(a), { x: 1, y: 0 }))).toBeUndefined();
    expect(offsetBetween([g], placeNodes([g], ids(a), { parentId: g.id, index: 2 }))).toBe(
      undefined,
    );
  });

  it('knows when everything is back in its place', () => {
    const a = layer('a');
    const nodes = [a, layer('b')];
    const there = moveNodes(nodes, ids(a), { x: 5, y: 5 });
    expect(isSameArrangement(nodes, there)).toBe(false);
    expect(isSameArrangement(nodes, moveNodes(there, ids(a), { x: -5, y: -5 }))).toBe(true);
  });
});

it('leaves out what is in a group that is there as well', () => {
  const inner = layer('inner');
  const g = group('g', [inner, layer('x')]);
  const a = layer('a');
  expect(topmost([a, g], ids(g, inner, a))).toEqual([a, g]);
  expect(topmost([a, g], ids(inner))).toEqual([inner]);
});
