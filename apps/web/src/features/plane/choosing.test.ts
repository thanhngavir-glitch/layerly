import type { PsdChange } from '@design-studio/psd-io';
import { describe, expect, it } from 'vitest';
import { choose, groupsOf, sentOnly, unsentCount } from './choosing.js';
import type { Comparison } from './plane-links.js';

const change = (kind: PsdChange['kind'], layer: string, nodeId?: number): PsdChange => ({
  ...{ kind, layer, detail: '' },
  ...(nodeId !== undefined && { nodeId }),
});
const between = (
  changes: PsdChange[],
  pictures: number[],
  chosen: number[] | null,
): Comparison => ({
  ...{ fromVersion: 1, toVersion: 2, fromHash: 'a', toHash: 'b', isKnown: true, more: 0 },
  ...{ changes, pictures, chosen },
});

describe('the changes of each top folder', () => {
  it('stand together with the folder itself, and keep their places in the whole list', () => {
    const groups = groupsOf([
      change('other', 'Canvas'),
      change('picture', 'Popup / Head / Icon', 5),
      change('picture', 'Bag / Slot', 7),
      change('added', 'Star', 9),
      change('moved', 'Popup', 2),
    ]);
    expect(
      groups.map(({ folder, items }) => [
        folder,
        items.map(({ at, change: { layer } }) => [at, layer]),
      ]),
    ).toEqual([
      [
        undefined,
        [
          [0, 'Canvas'],
          [3, 'Star'],
        ],
      ],
      [
        'Popup',
        [
          [1, 'Head / Icon'],
          [4, 'Popup'],
        ],
      ],
      ['Bag', [[2, 'Slot']]],
    ]);
  });

  it('are ticked and cleared together', () => {
    const some = choose(new Set([1, 8]), [1, 2, 3], true);
    expect([...some].sort()).toEqual([1, 2, 3, 8]);
    expect([...choose(some, [1, 2, 3], false)]).toEqual([8]);
  });
});

describe('what the developer sees', () => {
  // Folder 2 is new and has layer 3 in it. Folder 10 moved, and layer 11 in it is another picture.
  const changes = [
    change('picture', 'Popup / Button', 11),
    change('added', 'Bag', 2),
    change('removed', 'Old'),
    change('moved', 'Popup', 10),
    change('moved', 'Popup / Button', 11),
  ];
  const parentsOf = (id: number) => (id === 3 ? [{ id: 2 }] : id === 11 ? [{ id: 10 }] : []);
  const seen = (chosen: number[] | null) => {
    const { changes: shown, pictures } = sentOnly(between(changes, [3, 11], chosen), parentsOf);
    return [shown.map((each) => changes.indexOf(each)), pictures];
  };

  it('is everything as long as nobody chose', () => {
    expect(seen(null)).toEqual([
      [0, 1, 2, 3, 4],
      [3, 11],
    ]);
    expect(unsentCount(between(changes, [], null))).toBe(0);
  });

  it('is only what was sent, with its pictures and those in a new folder', () => {
    expect(seen([0])).toEqual([[0], [11]]);
    expect(seen([1, 2])).toEqual([[1, 2], [3]]);
    expect(seen([])).toEqual([[], []]);
    expect(unsentCount({ ...between(changes, [], [1, 2]), more: 4 })).toBe(7);
  });

  it('has no picture of a layer that only moved', () => {
    expect(seen([3, 4])).toEqual([[3, 4], []]);
  });
});
