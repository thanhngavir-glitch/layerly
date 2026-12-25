import { placeNodes } from '@design-studio/psd-io';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { describe, expect, it } from 'vitest';
import { treeDropAt } from './tree-drop.js';
import { treeRows } from './tree-rows.js';

const [back, a, b, front, empty] = [
  layer('back'),
  layer('a'),
  layer('b'),
  layer('front'),
  group('empty', []),
];
const box = group('box', [a, b]);
const nodes = [back, box, empty, front];
/** From top to bottom: front, empty, box, b, a, back. */
const rows = treeRows(nodes, new Set([box.id]), () => true);

const drop = (position: number, ...dragged: { id: number }[]) =>
  treeDropAt(nodes, rows, position, new Set(dragged.map(({ id }) => id)));
/** Names from front to back after the drop. */
const after = (position: number, dragged: { id: number }) => {
  const { place } = drop(position, dragged)!;
  const next = placeNodes(nodes, new Set([dragged.id]), place);
  return treeRows(next, new Set([box.id, empty.id]), () => true).map(
    ({ node, depth }) => '-'.repeat(depth) + node.name,
  );
};

describe('dropping layers in the list', () => {
  it('puts them in front of or behind the row', () => {
    expect(after(0.2, back)).toEqual(['back', 'front', 'empty', 'box', '-b', '-a']);
    expect(after(5.9, front)).toEqual(['empty', 'box', '-b', '-a', 'back', 'front']);
    expect(after(3.2, front)).toEqual(['empty', 'box', '-front', '-b', '-a', 'back']);
    expect(after(4.8, front)).toEqual(['empty', 'box', '-b', '-a', '-front', 'back']);
    expect(drop(3.2, front)!.mark).toBe('before');
    expect(drop(4.8, front)!.mark).toBe('after');
  });

  it('puts them into a group from its middle, and from below it when it is open', () => {
    expect(after(1.5, front)).toEqual(['empty', '-front', 'box', '-b', '-a', 'back']);
    expect(after(2.9, front)).toEqual(['empty', 'box', '-front', '-b', '-a', 'back']);
    expect(drop(1.9, front)!.mark).toBe('after');
  });

  it('takes a layer out of its group', () => {
    expect(after(2.1, a)).toEqual(['front', 'empty', 'a', 'box', '-b', 'back']);
  });

  it('puts them behind everything below the last row', () => {
    expect(drop(9, front)).toEqual({ place: { index: 0 }, row: back.id, mark: 'after' });
    expect(treeDropAt([], [], 0, new Set([1]))).toBeUndefined();
  });

  it('refuses to put a group into itself', () => {
    expect(drop(3.5, box)).toBeUndefined();
    expect(drop(2.5, box)).toBeUndefined();
    expect(drop(2.5, box, front)).toBeUndefined();
  });
});
