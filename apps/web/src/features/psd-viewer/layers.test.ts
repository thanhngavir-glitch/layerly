import { describe, expect, it } from 'vitest';
import type { PsdNode } from '@design-studio/psd-io';
import { hitTest, picturesAt } from './hit-test.js';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { treeRows } from './tree-rows.js';

const isVisible = (node: PsdNode) => node.visible;
const solid = () => 255;
const at = (x: number, y = 5) => ({ x, y });
const hit = (nodes: PsdNode[], point = at(5), alphaAt: (p: { hash: string }) => number = solid) =>
  hitTest(nodes, point, isVisible, alphaAt)?.name;

describe('the list of layers', () => {
  const tree = [layer('back'), group('panel', [layer('fill'), group('row', [layer('icon')])])];
  const names = (expanded: string[], nodes = tree) => {
    const ids = new Set<number>();
    const find = (all: PsdNode[]) =>
      all.forEach((node) => {
        if (expanded.includes(node.name)) ids.add(node.id);
        find(node.children ?? []);
      });
    find(nodes);
    return treeRows(nodes, ids, isVisible).map(({ node, depth }) => '-'.repeat(depth) + node.name);
  };

  it('goes from front to back and shows what is in open groups', () => {
    expect(names([])).toEqual(['panel', 'back']);
    expect(names(['panel'])).toEqual(['panel', '-row', '-fill', 'back']);
    expect(names(['panel', 'row'])).toEqual(['panel', '-row', '--icon', '-fill', 'back']);
  });

  it('marks everything in a group that is switched off', () => {
    const off = group('off', [layer('inside')], { visible: false });
    const rows = treeRows([off, layer('other')], new Set([off.id]), isVisible);
    expect(rows.map(({ node, isHidden }) => [node.name, isHidden])).toEqual([
      ['other', false],
      ['off', true],
      ['inside', true],
    ]);
  });
});

describe('finding the layer under the pointer', () => {
  it('takes the front layer, within groups as well', () => {
    expect(hit([layer('back'), layer('front')])).toBe('front');
    expect(hit([layer('back'), group('panel', [layer('fill'), layer('icon')])])).toBe('icon');
  });

  it('looks through pixels that are fully transparent', () => {
    const alphaAt = ({ hash }: { hash: string }) => (hash === 'front' ? 0 : 1);
    expect(hit([layer('back'), layer('front')], at(5), alphaAt)).toBe('back');
  });

  it('ignores layers that are switched off, and what is in a group that is', () => {
    const off = { visible: false };
    expect(hit([layer('back'), layer('front', off)])).toBe('back');
    expect(hit([layer('back'), group('panel', [layer('icon')], off)])).toBe('back');
    expect(hit([])).toBeUndefined();
  });

  it('finds nothing outside of the picture', () => {
    expect(hit([layer('small', { frame: { x: 2, y: 2, width: 3, height: 3 } })], at(5))).toBe(
      undefined,
    );
  });

  it('counts a clipped layer only where the layer below it is', () => {
    const base = layer('base', { frame: { x: 0, y: 0, width: 4, height: 10 } });
    const stack = [layer('back'), base, layer('shade', { clipped: true })];
    expect(hit(stack, at(2))).toBe('shade');
    expect(hit(stack, at(8))).toBe('back');
    expect(hit([layer('back'), { ...base, visible: false }, stack[2]!], at(2))).toBe('back');
  });

  it('respects the mask of a group', () => {
    const picture = { x: 0, y: 0, width: 5, height: 10, hash: 'mask', bytes: 1 };
    const masked = (outside: number) => [
      layer('back'),
      group('panel', [layer('icon')], { mask: { picture, outside } }),
    ];
    const alphaAt = ({ hash }: { hash: string }) => (hash === 'mask' ? 0 : 255);
    expect(hit(masked(0), at(2), solid)).toBe('icon');
    expect(hit(masked(0), at(8), solid)).toBe('back');
    expect(hit(masked(1), at(8), solid)).toBe('icon');
    expect(hit(masked(1), at(2), alphaAt)).toBe('back');
  });

  it('names the pictures it needs', () => {
    const nodes = [
      layer('back'),
      layer('far', { frame: { x: 50, y: 50, width: 5, height: 5 } }),
      group('panel', [layer('icon'), layer('off', { visible: false })]),
    ];
    expect(picturesAt(nodes, at(5), isVisible).map(({ hash }) => hash)).toEqual(['icon', 'back']);
  });
});
