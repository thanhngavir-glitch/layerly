import { describe, expect, it } from 'vitest';
import { comparePsd, type PsdLayers } from './compare.js';
import type { PsdNode, PsdTexts, Rect } from './manifest.js';
import { group, layer as made } from './test-nodes.js';

const at = (x: number, y: number, width = 10, height = 10): Rect => ({ x, y, width, height });
/** A layer as it comes from a file: its picture and its pixels have the same name here. */
const layer = (
  id: number | undefined,
  name: string,
  frame = at(0, 0),
  change: Partial<PsdNode> = {},
) =>
  made(name, {
    ...{ frame, source: `pixels of ${name}`, picture: { ...frame, hash: name, bytes: 1 } },
    ...(id !== undefined && { photoshopId: id }),
    ...change,
  });
const painted = (id: number | undefined, name: string, hash: string, frame = at(0, 0)) =>
  layer(id, name, frame, { source: hash, picture: { ...frame, hash, bytes: 1 } });
const file = (
  children: PsdNode[],
  texts?: PsdTexts,
  size = { width: 100, height: 100 },
): PsdLayers => ({
  manifest: { ...size, children },
  texts,
});
const linesOf = (before: PsdLayers, after: PsdLayers) =>
  comparePsd(before, after).changes.map(({ kind, layer: path, detail }) =>
    [kind, path, detail].filter(Boolean).join(' | '),
  );
/** The same layers as another program would write them, with these numbers. */
const lines = (before: PsdNode[], after: PsdNode[]) => linesOf(file(before), file(after));

describe('nothing to do', () => {
  const popup = () =>
    group('Popup', [layer(2, 'Panel'), layer(3, 'Icon', at(5, 5))], { photoshopId: 1 });

  it('after a plain save', () => {
    expect(comparePsd(file([popup()], {}), file([popup()], {}))).toEqual({
      changes: [],
      pictures: [],
    });
  });

  it.each<[string, PsdNode[], PsdNode[]]>([
    ['another order', [layer(1, 'A'), layer(2, 'B')], [layer(2, 'B'), layer(1, 'A')]],
    ['another number', [layer(1, 'A'), layer(2, 'B')], [layer(1, 'A'), layer(9, 'B')]],
    [
      'another name',
      [layer(1, 'A'), layer(2, 'B')],
      [layer(1, 'A'), { ...layer(2, 'B'), name: 'C' }],
    ],
    [
      'no numbers',
      [layer(undefined, 'A'), layer(undefined, 'B')],
      [layer(undefined, 'B'), layer(undefined, 'A')],
    ],
    [
      'a group around layers',
      [layer(1, 'A'), layer(2, 'B')],
      [group('New', [layer(1, 'A'), layer(2, 'B')])],
    ],
    ['a group taken away', [group('Old', [layer(undefined, 'A')])], [layer(undefined, 'A')]],
    [
      'a layer without anything in it',
      [layer(1, 'A')],
      [layer(1, 'A'), layer(2, 'Empty', at(0, 0, 0, 0), { picture: undefined })],
    ],
    ['an empty group', [layer(1, 'A')], [layer(1, 'A'), group('Empty', [])]],
    ['a lock', [layer(1, 'A')], [layer(1, 'A', at(0, 0), { locked: true })]],
  ])('after %s', (_name, before, after) => {
    expect(lines(before, after)).toEqual([]);
  });
});

describe('a change', () => {
  it('of the words shows the old ones and the new ones, once', () => {
    const word = (name: string, hash: string, frame: Rect) =>
      layer(5, name, frame, { kind: 'text', source: hash, picture: { ...frame, hash, bytes: 1 } });
    const before = word('Buy', 'one', at(10, 10, 20));
    const after = word('Buy now', 'two', at(10, 10, 40));
    expect(
      linesOf(file([before], { [before.id]: 'Buy' }), file([after], { [after.id]: 'Buy\nnow' })),
    ).toEqual(['text | Buy now | “Buy” → “Buy now”']);
    // Without the words it is still a new picture.
    expect(lines([before], [after])).toEqual(['picture | Buy now | 20 × 10 → 40 × 10']);
  });

  it('of the words goes to the right layer when names follow the words', () => {
    const word = (id: number, text: string, y: number) =>
      layer(id, text, at(0, y), { kind: 'text' });
    const texts = (nodes: PsdNode[]) => Object.fromEntries(nodes.map(({ id, name }) => [id, name]));
    const before = [word(5, '10', 0), word(6, '20', 50)];
    const after = [word(5, '20', 0), word(6, '30', 50)];
    expect(linesOf(file(before, texts(before)), file(after, texts(after)))).toEqual([
      'text | 30 | “20” → “30”',
      'text | 20 | “10” → “20”',
    ]);
  });

  it('of long words is cut', () => {
    const word = (hash: string) =>
      layer(1, 'Rules', at(0, 0), {
        kind: 'text',
        source: hash,
        picture: { ...at(0, 0), hash, bytes: 1 },
      });
    const [before, after] = [word('a'), word('b')];
    const [line] = linesOf(
      file([before], { [before.id]: 'x'.repeat(500) }),
      file([after], { [after.id]: 'y' }),
    );
    expect(line).toBe(`text | Rules | “${'x'.repeat(80)}…” → “y”`);
  });

  it('of the pixels is a picture, and says when the size is another', () => {
    const popup = (inner: PsdNode) => [group('Popup', [inner], { photoshopId: 1 })];
    expect(lines(popup(painted(2, 'Button', 'a')), popup(painted(2, 'Button', 'b')))).toEqual([
      'picture | Popup / Button',
    ]);
    expect(
      lines([painted(2, 'Button', 'a')], [painted(2, 'Button', 'b', at(0, 0, 30, 12))]),
    ).toEqual(['picture | Button | 10 × 10 → 30 × 12']);
  });

  it.each<[string, Partial<PsdNode>, string]>([
    ['the opacity', { opacity: 0.5 }, 'Opacity 100% → 50%'],
    ['the blending', { blend: 'multiply' }, 'Blending normal → multiply'],
    ['the clipping', { clipped: true }, 'Clipped now'],
    ['the effects', {}, 'Effects or mask'],
  ])('of %s is a look and not a picture', (_name, change, detail) => {
    const picture = { ...at(0, 0), hash: 'drawn differently', bytes: 1 };
    const after = layer(1, 'A', at(0, 0), { ...change, picture });
    expect(lines([layer(1, 'A')], [after])).toEqual([`look | A | ${detail}`]);
  });

  it('of the look and of the pixels gives both', () => {
    const after = { ...painted(1, 'A', 'new'), opacity: 0.5 };
    expect(lines([layer(1, 'A')], [after])).toEqual([
      'picture | A',
      'look | A | Opacity 100% → 50%',
    ]);
  });

  it('takes the opacity as the reason when nobody knows the pixels', () => {
    const old = layer(1, 'A', at(0, 0), { source: undefined });
    const picture = { ...at(0, 0), hash: 'new', bytes: 1 };
    expect(lines([old], [{ ...old, picture, opacity: 0.5 }])).toEqual([
      'look | A | Opacity 100% → 50%',
    ]);
    expect(lines([old], [{ ...old, picture }])).toEqual(['picture | A']);
  });

  it('is not that the pixels are only known for one of the versions', () => {
    const now = [group('Popup', [layer(2, 'A'), layer(3, 'B', at(20, 0))], { photoshopId: 1 })];
    const unknown = { source: undefined };
    const before = [
      group('Popup', [layer(2, 'A', at(0, 0), unknown), layer(3, 'B', at(20, 0), unknown)], {
        photoshopId: 1,
      }),
    ];
    expect(lines(before, now)).toEqual([]);
    expect(lines(now, before)).toEqual([]);
    const moved = [layer(2, 'A', at(5, 0))];
    expect(lines([layer(2, 'A', at(0, 0), unknown)], moved)).toEqual([
      'moved | A | x 0, y 0 → x 5, y 0',
    ]);
  });

  it('of the mask of a group is a look of the group', () => {
    const popup = (hash: string) =>
      group('Popup', [layer(2, 'A')], {
        photoshopId: 1,
        mask: { outside: 0, picture: { ...at(0, 0), hash, bytes: 1 } },
      });
    expect(lines([popup('a')], [popup('b')])).toEqual(['look | Popup | Mask']);
  });

  it('of the canvas is one line, also when everything in it went along', () => {
    const inside = (by: number) => [layer(1, 'A', at(by, by)), layer(2, 'B', at(20 + by, by))];
    expect(
      linesOf(file(inside(0)), file(inside(25), undefined, { width: 150, height: 150 })),
    ).toEqual(['other | Canvas | 100 × 100 → 150 × 150']);
  });

  it('switches a group off and on in one line', () => {
    const popup = (visible: boolean) => [
      group('Popup', [layer(2, 'A'), layer(3, 'B')], { photoshopId: 1, visible }),
    ];
    expect(lines(popup(true), popup(false))).toEqual(['hidden | Popup']);
    expect(lines(popup(false), popup(true))).toEqual(['shown | Popup']);
  });
});

describe('a layer that moved', () => {
  it('says where it was and where it is', () => {
    expect(lines([layer(1, 'A', at(10, 20))], [layer(1, 'A', at(30, 20))])).toEqual([
      'moved | A | x 10, y 20 → x 30, y 20',
    ]);
    // One pixel counts as well.
    expect(lines([layer(1, 'A', at(10, 20))], [layer(1, 'A', at(11, 20))])).toHaveLength(1);
  });

  it('did not move when it only grew from an edge or from the middle', () => {
    const grown = (frame: Rect) =>
      lines([painted(1, 'A', 'a', at(50, 50, 20, 10))], [painted(1, 'A', 'b', frame)]);
    for (const frame of [at(50, 50, 40, 10), at(30, 50, 40, 10), at(40, 45, 40, 20)])
      expect(grown(frame)).toEqual([expect.stringMatching(/^picture/)]);
    expect(grown(at(0, 0, 40, 10))).toEqual([
      expect.stringMatching(/^picture/),
      'moved | A | x 50, y 50 → x 0, y 0',
    ]);
  });

  it('did not move when it got a shadow to one side', () => {
    const picture = { ...at(8, 9, 30, 34), hash: 'with shadow', bytes: 1 };
    expect(
      lines([layer(1, 'A', at(10, 10))], [layer(1, 'A', at(8, 9, 30, 34), { picture })]),
    ).toEqual(['look | A | Effects or mask']);
  });

  it('is one line for a group, whatever changed inside', () => {
    const popup = (by: number, icon: PsdNode) => [
      group(
        'Popup',
        [group('Head', [layer(3, 'Title', at(by, 0)), icon]), layer(4, 'Panel', at(by, 40))],
        {
          photoshopId: 1,
          frame: at(by, 0, 50, 50),
        },
      ),
    ];
    expect(
      lines(
        popup(0, painted(5, 'Icon', 'a', at(20, 0))),
        popup(15, painted(5, 'Icon', 'b', at(35, 0, 14))),
      ),
    ).toEqual([
      'picture | Popup / Head / Icon | 10 × 10 → 14 × 10',
      'moved | Popup | x 0, y 0 → x 15, y 0',
    ]);
  });

  it('is named itself when the others in the group stayed', () => {
    const popup = (x: number) => [
      group('Popup', [layer(2, 'A', at(x, 0)), layer(3, 'B', at(40, 40))]),
    ];
    expect(lines(popup(0), popup(5))).toEqual(['moved | Popup / A | x 0, y 0 → x 5, y 0']);
  });
});

describe('layers that came and went', () => {
  const popup = () =>
    group('Popup', [layer(7, 'Panel', at(1, 2, 30, 40)), group('Inner', [layer(8, 'Icon')])], {
      photoshopId: 6,
      frame: at(1, 2, 30, 40),
    });

  it('count once for a whole group', () => {
    expect(lines([layer(1, 'A')], [layer(1, 'A'), popup()])).toEqual([
      'added | Popup | 30 × 40 at x 1, y 2',
    ]);
    expect(lines([layer(1, 'A'), popup()], [layer(1, 'A')])).toEqual(['removed | Popup']);
  });

  it('are named themselves in a group that stays', () => {
    const with2 = [group('Popup', [layer(2, 'A'), layer(3, 'B')], { photoshopId: 1 })];
    const with1 = [group('Popup', [layer(2, 'A')], { photoshopId: 1 })];
    expect(lines(with1, with2)).toEqual(['added | Popup / B | 10 × 10 at x 0, y 0']);
    expect(lines(with2, with1)).toEqual(['removed | Popup / B']);
  });

  it('keep the old place and picture of what is gone', () => {
    const [change] = comparePsd(file([layer(1, 'A', at(3, 4))]), file([])).changes;
    expect(change).toEqual({
      ...{ kind: 'removed', layer: 'A', detail: '', frame: at(3, 4) },
      before: { ...at(3, 4), hash: 'A', bytes: 1 },
    });
  });

  it('count when they only adjust others', () => {
    const curves = layer(2, 'Curves', at(0, 0, 0, 0), { kind: 'adjustment', picture: undefined });
    expect(lines([layer(1, 'A')], [layer(1, 'A'), curves])).toEqual(['added | Curves']);
  });
});

describe('numbers of layers that cannot be trusted', () => {
  it('are left aside when a program gave them out anew', () => {
    const names = ['A', 'B', 'C', 'D'];
    const before = names.map((name, index) => layer(index + 1, name, at(index * 20, 0)));
    const after = ['New', ...names].map((name, index) =>
      layer(index + 1, name, at((index - 1) * 20, 0)),
    );
    expect(lines(before, after)).toEqual(['added | New | 10 × 10 at x -20, y 0']);
  });

  it('are left aside when several layers have the same one', () => {
    const before = [layer(1, 'A'), layer(1, 'B', at(20, 0))];
    const after = [layer(1, 'B', at(20, 0)), layer(1, 'A')];
    expect(lines(before, after)).toEqual([]);
  });

  it('do not make one layer of two that have nothing in common', () => {
    const before = [layer(1, 'A'), layer(2, 'Logo')];
    const after = [layer(1, 'A'), layer(2, 'Title', at(0, 0), { kind: 'text' })];
    expect(lines(before, after)).toEqual(['added | Title | 10 × 10 at x 0, y 0', 'removed | Logo']);
  });

  it('do not count when a program gave them to other layers, only the words and names do', () => {
    const word = (id: number, words: string, y: number) =>
      layer(id, words, at(0, y, 40), { kind: 'text' });
    const settings = (first: number, ...rows: string[]) => [
      group(
        'Settings',
        rows.map((words, index) => word(first + index, words, index * 20)),
        { photoshopId: first + 50 },
      ),
    ];
    const read = (nodes: PsdNode[]) =>
      file(
        nodes,
        Object.fromEntries(nodes[0]!.children!.map(({ id, name }) => [id, name] as const)),
      );
    const rows = ['Music', 'Sound', 'Server', 'Language', 'Log out'];
    const before = read(settings(1, ...rows));
    expect(linesOf(before, read(settings(2, ...rows)))).toEqual([]);
    expect(linesOf(before, read(settings(0, ...rows)))).toEqual([]);
    // New words in the same place are one line, also when neither number nor name is left.
    expect(linesOf(before, read(settings(2, 'Music', 'Effects', ...rows.slice(2))))).toEqual([
      'text | Settings / Effects | “Sound” → “Effects”',
    ]);
  });

  it('do not count for single layers either', () => {
    const others = ['A', 'B', 'C'].map((name, index) => layer(index + 1, name, at(index * 20, 0)));
    const before = [...others, painted(9, 'btn_close', 'a', at(0, 50, 40, 12))];
    const after = [...others, painted(9, 'bg_star', 'b', at(60, 70, 25, 25))];
    expect(lines(before, after)).toEqual([
      'added | bg_star | 25 × 25 at x 60, y 70',
      'removed | btn_close',
    ]);
    // The same layer with another name and another picture is where it was.
    expect(lines(before, [...others, painted(9, 'btn_exit', 'b', at(0, 50, 42, 12))])).toEqual([
      'picture | btn_exit | 40 × 12 → 42 × 12',
    ]);
  });

  it('are not replaced by names that Photoshop gives by itself', () => {
    const before = [painted(undefined, 'Layer 2', 'a', at(0, 0, 40, 12)), layer(undefined, 'A')];
    const after = [painted(undefined, 'Layer 2', 'b', at(60, 60, 20, 30)), layer(undefined, 'A')];
    expect(lines(before, after)).toEqual([
      'added | Layer 2 | 20 × 30 at x 60, y 60',
      'removed | Layer 2',
    ]);
    // In its place, or with a name that somebody chose, it is the same one.
    const there = painted(undefined, 'Layer 2', 'b', at(0, 0, 40, 14));
    expect(lines(before, [there, before[1]!])).toEqual(['picture | Layer 2 | 40 × 12 → 40 × 14']);
    const button = (hash: string, frame: Rect) => [painted(undefined, 'btn_buy', hash, frame)];
    expect(lines(button('a', at(0, 0)), button('b', at(60, 60, 30)))).toEqual([
      'picture | btn_buy | 10 × 10 → 30 × 10',
      'moved | btn_buy | x 0, y 0 → x 60, y 60',
    ]);
  });

  it('are not needed for layers with the same name', () => {
    const icons = (...places: number[]) => places.map((x) => layer(undefined, 'icon', at(x, 0)));
    expect(lines(icons(0, 20, 40), icons(40, 0, 25))).toEqual([
      'moved | icon | x 20, y 0 → x 25, y 0',
    ]);
  });
});

describe('a file that was made again', () => {
  /** A popup whose layers all have a name and a picture of their own. */
  const popup = (name: string, style: string, count: number, first: number) =>
    group(
      name,
      Array.from({ length: count }, (_, index) =>
        layer(first + index, `${style} ${name} ${index}`, at(index * 3, 0)),
      ),
      { photoshopId: first + count },
    );

  it('says so first, with one line for each popup that came or went', () => {
    const before = [popup('Settings', 'old', 12, 1), popup('Rules', 'old', 9, 20)];
    const after = [
      popup('settings', 'new', 11, 1),
      popup('Shop', 'new', 12, 20),
      popup('Gifts', 'new', 9, 40),
    ];
    // One layer that was used again does not take a popup apart.
    after[1]!.children![3] = layer(99, 'old Rules 4', at(70, 70));
    expect(lines(before, after)).toEqual([
      'other | Most of the file is new | 32 of 32 layers',
      'added | Gifts | 10 × 10 at x 0, y 0',
      'added | Shop | 10 × 10 at x 0, y 0',
      'added | settings | 10 × 10 at x 0, y 0',
      'removed | Rules',
      'removed | Settings',
    ]);
  });

  it('does not say so for popups that came into a file that stays', () => {
    const old = popup('Settings', 'old', 20, 1);
    expect(lines([old], [old, popup('Shop', 'new', 30, 50)])).toEqual([
      'added | Shop | 10 × 10 at x 0, y 0',
    ]);
  });

  it('names what is new next to layers that only got a group around them', () => {
    const old = [1, 2, 3].map((id) => layer(id, `old ${id}`, at(id * 20, 0)));
    const fresh = [4, 5, 6, 7].map((id) => layer(id, `new ${id}`, at(0, id * 10)));
    expect(lines(old, [group('Popup', [...old, ...fresh])])).toHaveLength(4);
  });
});

it('puts the most important first, and lists the pictures that are new', () => {
  const before = [
    layer(1, 'Hide me'),
    layer(2, 'Fade me'),
    layer(3, 'Move me'),
    layer(4, 'Remove me'),
    painted(5, 'Paint me', 'a'),
    layer(6, 'Say it', at(0, 0), { kind: 'text' }),
    layer(7, 'Same'),
  ];
  const faded = { ...at(0, 0), hash: 'faded', bytes: 1 };
  const after = [
    layer(1, 'Hide me', at(0, 0), { visible: false }),
    layer(2, 'Fade me', at(0, 0), { opacity: 0.2, picture: faded }),
    layer(3, 'Move me', at(9, 9)),
    group('Popup', [layer(8, 'Added', at(1, 1))]),
    painted(5, 'Paint me', 'b'),
    layer(6, 'Say it', at(0, 0), {
      kind: 'text',
      picture: { ...at(0, 0), hash: 'said', bytes: 1 },
    }),
    layer(7, 'Same'),
  ];
  const { changes, pictures } = comparePsd(
    file(before, { [before[5]!.id]: 'a' }),
    file(after, { [after[5]!.id]: 'b' }),
  );
  expect(changes.map(({ kind, layer: path }) => `${kind} ${path}`)).toEqual([
    'text Say it',
    'picture Paint me',
    'added Popup',
    'removed Remove me',
    'moved Move me',
    'look Fade me',
    'hidden Hide me',
  ]);
  const [added] = after[3]!.children!;
  expect(pictures).toEqual([after[1]!.id, added!.id, after[4]!.id, after[5]!.id]);
});
