import { describe, expect, it } from 'vitest';
import type { MadeLayer } from '../samples.js';
import type { PsdEdit } from './edits.js';
import { joined, readStructure, setBlock, writeStructure } from './structure.js';
import {
  box,
  changedParts,
  edited,
  layersOf,
  makeDocument,
  outline,
  recordOf,
} from './test-parts.js';

const group = (id: number, children: MadeLayer[]): MadeLayer => ({
  ...{ id, name: `Group ${id}`, children },
});
const clipped = (id: number, left = 0) => box(id, left, { clipping: true });
const document = makeDocument([
  ...[box(1), box(2, 5), clipped(3, 6), clipped(4, 7)],
  group(5, [box(6, 20), group(7, [box(8, 30)]), box(9, 25)]),
  box(10, 40),
]);
const run = (...edits: PsdEdit[]) => edited(document, edits);
const pixels = (width: number, height: number, x: number, y: number) => ({
  ...{ width, height, x, y },
  data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => (at * 7) % 256),
});

describe('settings of a layer', () => {
  it.each(['Nền', 'Tên rất dài với đủ dấu tiếng Việt: ặ ẫ ữ ỹ và 🎨 nữa', 'a'])(
    'renames to %s and changes nothing else',
    (name) => {
      const { after, changed } = run({ type: 'rename', id: 6, name });
      expect(changed.filter((part) => !['6 luni', '6 shortName', '6 lnsr'].includes(part))).toEqual(
        [],
      );
      expect(changed).toContain('6 luni');
      expect(layersOf(after).get(name)?.box).toMatchObject({ x: 20, y: 0 });
      expect(recordOf(after, 6).shortName.length % 4).toBe(0);
    },
  );

  it('hides and shows, also a group', () => {
    const hidden = run({ type: 'show', id: 5, visible: false });
    expect(hidden.changed).toEqual(['5 settings']);
    expect(layersOf(hidden.after).get('Group 5')?.visible).toBe(false);
    const shown = edited(hidden.after, [{ type: 'show', id: 5, visible: true }]);
    expect(changedParts(document, shown.after)).toEqual([]);
  });

  it('sets the opacity', () => {
    const { after, changed } = run({ type: 'opacity', id: 2, opacity: 0.5 });
    expect(changed).toEqual(['2 settings']);
    expect(recordOf(after, 2).opacity).toBe(128);
    expect(() => run({ type: 'opacity', id: 2, opacity: 1.5 })).toThrow('between 0 and 1');
  });

  it('locks and unlocks', () => {
    const { after, changed } = run({ type: 'lock', id: 2, locked: true });
    expect(changed).toEqual(['2 lspf', '2 settings']);
    expect(recordOf(after, 2).flags & 1).toBe(1);
    // The lock for all. Photoshop does not take the three others together for it.
    expect([...recordOf(after, 2).blocks.find(({ key }) => key === 'lspf')!.content]).toEqual([
      ...[0x80, 0, 0, 0],
    ]);
    const open = edited(after, [{ type: 'lock', id: 2, locked: false }]);
    expect(recordOf(open.after, 2).flags & 1).toBe(0);
    expect([...recordOf(open.after, 2).blocks.find(({ key }) => key === 'lspf')!.content]).toEqual([
      ...[0, 0, 0, 0],
    ]);
  });
});

describe('the order of layers', () => {
  it('starts as it was made', () => {
    expect(outline(document)).toBe('1 2 3c 4c 5(6 7(8) 9) 10');
  });

  it.each<[string, PsdEdit[], string]>([
    ['deletes a layer', [{ type: 'delete', id: 1 }], '2 3c 4c 5(6 7(8) 9) 10'],
    ['deletes a group with its layers', [{ type: 'delete', id: 5 }], '1 2 3c 4c 10'],
    [
      'releases what was clipped to a deleted layer',
      [{ type: 'delete', id: 2 }],
      '1 3 4 5(6 7(8) 9) 10',
    ],
    [
      'moves a layer into a group',
      [{ type: 'place', id: 10, parent: 7, above: 8 }],
      '1 2 3c 4c 5(6 7(8 10) 9)',
    ],
    [
      'moves a layer out of a group',
      [{ type: 'place', id: 8, parent: null, above: null }],
      '8 1 2 3c 4c 5(6 7() 9) 10',
    ],
    [
      'moves a group with its layers',
      [{ type: 'place', id: 7, parent: null, above: 10 }],
      '1 2 3c 4c 5(6 9) 10 7(8)',
    ],
    [
      'clips what is put between clipped layers',
      [{ type: 'place', id: 10, parent: null, above: 3 }],
      '1 2 3c 10c 4c 5(6 7(8) 9)',
    ],
    [
      'changes the order of clipped layers',
      [{ type: 'place', id: 4, parent: null, above: 2 }],
      '1 2 4c 3c 5(6 7(8) 9) 10',
    ],
    [
      'releases a clipped layer that is put elsewhere',
      [{ type: 'place', id: 4, parent: 5, above: 6 }],
      '1 2 3c 5(6 4 7(8) 9) 10',
    ],
  ])('%s', (_, edits, expected) => {
    const { after, changed } = run(...edits);
    expect(outline(after)).toBe(expected);
    const isExpected = /^(\d+ settings|resource (1024|1026|1069|1072))$/;
    const gone = outline(document)
      .match(/\d+/g)!
      .filter((id) => !outline(after).match(/\d+/g)!.includes(id));
    const others = changed.filter((part) => !gone.includes(part.split(' ')[0]!));
    expect(others.filter((part) => !isExpected.test(part))).toEqual([]);
  });

  it('keeps the lists of the document as long as its layers', () => {
    const { after } = run({ type: 'delete', id: 10 }, { type: 'delete', id: 7 });
    const { records, resources } = readStructure(after);
    const lengths = new Map(resources.map(({ id, content }) => [id, content.length]));
    expect(lengths.get(1026)).toBe(records.length * 2);
    expect(lengths.get(1072)).toBe(records.length);
    // The deleted layer was the selected one.
    expect(resources.find(({ id }) => id === 1069)!.content).toEqual(new Uint8Array(2));
  });

  it('keeps what the document says about a layer elsewhere with the layer', () => {
    const bytes = makeDocument([box(1, 0, { linkGroup: 7 }), box(2), box(3, 0, { linkGroup: 9 })]);
    const { after } = edited(bytes, [
      { type: 'place', id: 1, parent: null, above: 3 },
      { type: 'delete', id: 2 },
    ]);
    const list = readStructure(after).resources.find(({ id }) => id === 1026)!.content;
    expect([...list]).toEqual([0, 9, 0, 7]);
    // The lowest layer was the active one and now lies on top.
    const active = readStructure(after).resources.find(({ id }) => id === 1024)!.content;
    expect([...active]).toEqual([0, 1]);
  });

  it('refuses places that do not exist', () => {
    const place = (id: number, parent: number | null, above: number | null) => () =>
      run({ type: 'place', id, parent, above });
    expect(place(5, 7, null)).toThrow('into itself');
    expect(place(1, 2, null)).toThrow('into groups');
    expect(place(1, 5, 10)).toThrow('no layer number 10 there');
    expect(place(77, null, null)).toThrow('no layer with the number 77');
    expect(place(5, null, 2)).toThrow('between clipped layers');
  });

  it('refuses to change the background, which can only be hidden or deleted', () => {
    const file = readStructure(document);
    setBlock(file.records[0]!, 'lnsr', new TextEncoder().encode('bgnd'));
    const bytes = joined(writeStructure(file));
    expect(() => edited(bytes, [{ type: 'move', id: 1, dx: 1, dy: 0 }])).toThrow('background');
    expect(() => edited(bytes, [{ type: 'place', id: 10, parent: null, above: null }])).toThrow(
      'below the background',
    );
    expect(edited(bytes, [{ type: 'show', id: 1, visible: false }]).changed).toEqual([
      '1 settings',
    ]);
  });

  it('refuses to delete layers that layer comps may refer to', () => {
    const file = readStructure(document);
    const content = new Uint8Array(4);
    file.resources.push({ signature: '8BIM', id: 1065, name: new Uint8Array(2), content });
    const bytes = joined(writeStructure(file));
    expect(() => edited(bytes, [{ type: 'delete', id: 1 }])).toThrow('layer comps');
  });
});

describe('a new layer with pixels', () => {
  it.each([false, true])('has its own number, place and pixels (PSB: %s)', (isLarge) => {
    const bytes = makeDocument([box(1), group(2, [box(3)])], isLarge);
    const picture = pixels(200, 5, -30, 12);
    const layer = { name: 'Ảnh mới', pixels: picture, opacity: 0.5 };
    const { after, added, changed } = edited(bytes, [{ type: 'add', parent: 2, above: 3, layer }]);
    expect(added).toEqual([91]);
    expect(outline(after)).toBe('1 2(3 91)');
    const others = changed.filter((part) => !part.startsWith('91 '));
    const lists = [1026, 1044, 1072].map((id) => `resource ${id}`);
    expect(others).toEqual(lists);
    const seen = layersOf(after).get('Ảnh mới')!;
    expect(seen).toMatchObject({ box: { x: -30, y: 12, width: 200, height: 5 } });
    expect([...seen.read()!.data]).toEqual([...picture.data]);
    expect(recordOf(after, 91).opacity).toBe(128);
  });

  it('never gets the number of a layer that was deleted', () => {
    const layer = { name: 'New', pixels: pixels(2, 2, 0, 0) };
    const { added } = run(
      { type: 'add', parent: null, above: 10, layer },
      { type: 'delete', id: 91 },
      { type: 'add', parent: null, above: 10, layer },
    );
    expect(added).toEqual([91, 92]);
  });
});
