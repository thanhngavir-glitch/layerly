import { DEFAULT_LOOK, type PlacedEffect } from '@design-studio/effects';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { expect, it } from 'vitest';
import { layerPosition, listRows } from './tree-rows.js';

it('dragged layers find their place when effects are in the list', () => {
  const [back, a, front] = [layer('back'), layer('a'), layer('front')];
  const box = group('box', [a]);
  const placed = (id: string, slot: PlacedEffect['slot']): PlacedEffect => ({
    ...{ slot, isLost: false },
    effect: {
      ...{ id, kind: 'picture', name: id, look: DEFAULT_LOOK, files: [] },
      facts: { box: { x: 0, y: 0, width: 1, height: 1 } },
    },
  });
  const rows = listRows([back, box, front], new Set([box.id]), () => true, [
    placed('in the group', { parentId: box.id, index: 0 }),
    placed('below the group', { index: 1 }),
    placed('on top', { index: 3 }),
  ]);
  // on top, front, box, a, in the group, below the group, back
  const positions = [0.5, 1.7, 2.2, 3.4, 4.5, 5.5, 6.9, 9].map((at) => layerPosition(rows, at));
  expect(positions.map((at) => Math.round(at * 100) / 100)).toEqual([
    // Within the group it is the end of `a`, and below the group the beginning of `back`.
    ...[0.01, 0.7, 1.2, 2.4, 2.99, 3.01, 3.9, 4],
  ]);
});
