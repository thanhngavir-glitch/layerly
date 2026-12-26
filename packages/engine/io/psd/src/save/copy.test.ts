import { describe, expect, it } from 'vitest';
import { makePsd } from '../samples.js';
import { editStructure, type PsdEdit } from './edits.js';
import { readPlaced } from './move.js';
import { joined, readStructure, writeStructure, type LayerRecord } from './structure.js';
import { box, edited, layersOf, makeDocument, outline, recordOf } from './test-parts.js';
import { readTree } from './tree.js';

const clipped = (id: number) => box(id, id, { clipping: true });
const layers = [
  ...[box(1), box(2), clipped(3), clipped(4)],
  {
    ...{ id: 5, name: 'Group 5', opacity: 0.5 },
    children: [box(6), { id: 7, name: 'Group 7', children: [box(8)] }, box(9)],
  },
  box(10),
];
const last = (after: Uint8Array) =>
  Buffer.from(readStructure(after).resources.find(({ id }) => id === 1044)!.content).readUInt32BE();
/** Everything about a layer besides its number. */
const looks = ({ blocks, ...record }: LayerRecord) => ({
  ...record,
  blocks: blocks.filter(({ key }) => key !== 'lyid'),
  isTarget: false,
});

describe.each([false, true])('new things in a document (PSB: %s)', (isLarge) => {
  const document = makeDocument(layers, isLarge);
  const run = (...edits: PsdEdit[]) => edited(document, edits);

  it('copies a layer with all it has', () => {
    const { after, added, changed } = run({ type: 'copy', id: 6, parent: 5, above: 6 });
    expect(added).toEqual([91]);
    expect(outline(after)).toBe('1 2 3c 4c 5(6 91 7(8) 9) 10');
    expect(looks(recordOf(after, 91))).toEqual(looks(recordOf(document, 6)));
    expect(changed.filter((part) => !/^(91 |resource (1024|1026|1044|1072)$)/.test(part))).toEqual(
      [],
    );
    expect(last(after)).toBe(91);
  });

  it('copies a group with everything in it', () => {
    const { after, added } = run({ type: 'copy', id: 5, parent: null, above: 10 });
    expect(outline(after)).toMatch(/^1 2 3c 4c 5\(6 7\(8\) 9\) 10 \d+\(\d+ \d+\(\d+\) \d+\)$/);
    const [, , , , , , group] = readTree(readStructure(after).records);
    const [first, inner, top] = group!.children!;
    // Each group comes before its layers.
    expect(added).toEqual([group, first, inner, inner!.children![0], top].map((each) => each!.id));
    [5, 6, 7, 8, 9].forEach((id, index) =>
      expect(looks(recordOf(after, added[index]!))).toEqual(looks(recordOf(document, id))),
    );
    const numbers = readStructure(after).records.map(({ blocks }) =>
      Buffer.from(blocks.find(({ key }) => key === 'lyid')?.content ?? []).toString('hex'),
    );
    const known = numbers.filter((number) => number !== '');
    expect(new Set(known).size).toBe(known.length);
    expect(last(after)).toBeGreaterThanOrEqual(Math.max(...added));
  });

  it('keeps what a copy is clipped to only where that is', () => {
    const near = run({ type: 'copy', id: 4, parent: null, above: 4 });
    expect(outline(near.after)).toBe('1 2 3c 4c 91c 5(6 7(8) 9) 10');
    const far = run({ type: 'copy', id: 4, parent: null, above: 10 });
    expect(outline(far.after)).toBe('1 2 3c 4c 5(6 7(8) 9) 10 91');
  });

  it('puts a copy of a group into the group itself', () => {
    const { after } = run({ type: 'copy', id: 7, parent: 7, above: 8 });
    expect(outline(after)).toBe('1 2 3c 4c 5(6 7(8 91(93)) 9) 10');
  });

  it('makes a group that layers can be put into, also in the next call', () => {
    const file = readStructure(document);
    const [id] = editStructure(file, [
      { type: 'group', name: 'Nhóm mới', opacity: 0.4, parent: 5, above: 6 },
    ]);
    const more = editStructure(file, [
      { type: 'place', id: 10, parent: id!, above: null },
      { type: 'copy', id: 1, parent: id!, above: 10 },
    ]);
    const after = joined(writeStructure(file));
    expect(outline(after)).toBe(`1 2 3c 4c 5(6 ${id}(10 ${more[0]}) 7(8) 9)`);
    expect(layersOf(after).get('Nhóm mới')).toMatchObject({ visible: true, blend: 'pass through' });
    expect(recordOf(after, id!).opacity).toBe(102);
    expect(last(after)).toBe(more[0]);
  });

  it('takes clipped layers along only when that is wanted', () => {
    const place = { type: 'place', id: 2, parent: 5, above: 6 } as const;
    expect(outline(run(place).after)).toBe('1 3 4 5(6 2 7(8) 9) 10');
    const along = { ...place, withClipped: true };
    expect(outline(run(along).after)).toBe('1 5(6 2 3c 4c 7(8) 9) 10');
    expect(outline(run({ ...along, parent: null, above: null }).after)).toBe(
      '2 3c 4c 1 5(6 7(8) 9) 10',
    );
    // A layer that is clipped itself has no others.
    expect(outline(run({ ...along, id: 3 }).after)).toBe('1 2 4c 5(6 3 7(8) 9) 10');
    expect(() => run({ ...along, parent: null, above: 4 })).toThrow('into itself');
  });

  it('copies clipped layers along only when that is wanted', () => {
    const copy = { type: 'copy', id: 2, parent: 5, above: 6 } as const;
    expect(outline(run(copy).after)).toBe('1 2 3c 4c 5(6 91 7(8) 9) 10');
    const { after, added } = run({ ...copy, withClipped: true });
    expect(outline(after)).toBe('1 2 3c 4c 5(6 91 92c 93c 7(8) 9) 10');
    expect(added).toEqual([91, 92, 93]);
  });

  it('refuses to copy the background', () => {
    const lnsr = { signature: '8BIM', key: 'lnsr', content: new TextEncoder().encode('bgnd') };
    const file = readStructure(document);
    file.records[0]!.blocks.push(lnsr);
    const copy: PsdEdit = { type: 'copy', id: 1, parent: null, above: 1 };
    expect(() => editStructure(file, [copy])).toThrow('background');
  });
});

describe('the copy of a smart object', () => {
  const file = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
  const transform = [0, 0, 10, 0, 10, 10, 0, 10];
  const document = makePsd(
    ...[20, 20],
    [box(1, 0, { placedLayer: { id: file, type: 'raster', width: 10, height: 10, transform } })],
    { linkedFiles: [{ id: file, name: 'made.png', type: 'png ', data: Uint8Array.of(1, 2, 3) }] },
  );
  const fields = (bytes: Uint8Array, id: number) =>
    readPlaced(recordOf(bytes, id).blocks.find(({ key }) => key === 'SoLd')!.content).fields;
  const { after, added } = edited(document, [{ type: 'copy', id: 1, parent: null, above: 1 }]);

  it('shows the same file under a name of its own', () => {
    const [old, now] = [fields(after, 1), fields(after, added[0]!)];
    expect(now.get('Idnt')!.value).toBe(old.get('Idnt')!.value);
    expect(now.get('placed')!.value).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/);
    expect(now.get('placed')!.value).not.toBe(old.get('placed')!.value);
    expect(now.get('Trnf')!.value).toEqual(old.get('Trnf')!.value);
  });

  it('keeps the file when the first one is deleted', () => {
    const files = (bytes: Uint8Array) =>
      readStructure(bytes).globals.filter(({ key, content }) => key === 'lnk2' && content.length);
    const left = edited(after, [{ type: 'delete', id: 1 }]).after;
    expect(files(left)).toHaveLength(1);
    expect(files(edited(left, [{ type: 'delete', id: added[0]! }]).after)).toHaveLength(0);
  });
});
