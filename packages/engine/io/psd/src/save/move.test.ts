import type { Layer } from 'ag-psd';
import { describe, expect, it } from 'vitest';
import { Reader } from '../byte-reader.js';
import { numbersIn, readDescriptor } from './descriptor.js';
import { readPlaced } from './move.js';
import { blockOf, joined, readStructure, setBlock, writeStructure } from './structure.js';
import { box, changedParts, edited, layersOf, makeDocument, recordOf } from './test-parts.js';

const points = (...places: [number, number][]) =>
  places.map(([x, y]) => ({ linked: true, points: [x, y, x, y, x, y] }));
const vectorMask = (extra = {}): Layer['vectorMask'] => ({
  paths: [
    {
      ...{ open: false, operation: 'combine', fillRule: 'even-odd' },
      knots: points([5, 5], [25, 5], [25, 15], [5, 15]),
    },
  ],
  ...extra,
});
const px = (value: number) => ({ value, units: 'Pixels' as const });
const shape = {
  vectorFill: { type: 'color' as const, color: { r: 10, g: 20, b: 30 } },
  vectorMask: vectorMask(),
  vectorOrigination: {
    keyDescriptorList: [
      {
        ...{ keyOriginType: 1, keyOriginResolution: 72 },
        keyOriginShapeBoundingBox: { top: px(5), left: px(5), bottom: px(15), right: px(25) },
        transform: [1, 0, 0, 1, 3, 4],
      },
    ],
  },
};
const placed = {
  placedLayer: {
    ...{ id: '20953ddb-9391-11ec-b4f1-c15674f50bc4', type: 'raster' as const },
    transform: [10, 10, 30, 10, 30, 20, 10, 20],
    ...{ width: 20, height: 10 },
  },
};
const mask = { left: 2, top: 1, right: 8, bottom: 9 };
const document = makeDocument([
  box(1, 0, { mask, maskPaint: (x) => x * 40 }),
  box(2, 5, shape),
  box(3, 10, placed),
  { id: 4, name: 'Group 4', children: [box(5, 3), box(6, 9, shape)] },
]);
const move = (id: number, dx: number, dy: number, more = {}) =>
  edited(document, [{ type: 'move', id, dx, dy, ...more }]);
/** The box of a mask with its value and flags, from its bytes. */
const maskOf = (bytes: Uint8Array, id: number) => {
  const reader = new Reader(recordOf(bytes, id).mask);
  return [reader.i32(), reader.i32(), reader.i32(), reader.i32()];
};

describe('a layer that is moved', () => {
  it('takes a linked mask along and keeps all pixels', () => {
    const { after, changed } = move(1, 7, -3);
    expect(changed).toEqual(['1 box', '1 mask']);
    expect(recordOf(after, 1).box).toEqual({ top: -3, left: 7, bottom: 7, right: 17 });
    expect(maskOf(after, 1)).toEqual([-2, 9, 6, 15]);
  });

  it('leaves an unlinked mask when that is wanted', () => {
    const file = readStructure(document);
    const record = file.records[0]!;
    record.mask = new Uint8Array(record.mask);
    record.mask[17]! |= 1;
    const bytes = joined(writeStructure(file));
    const edit = { type: 'move' as const, id: 1, dx: 7, dy: -3 };
    expect(edited(bytes, [{ ...edit, keepsUnlinked: true }]).changed).toEqual(['1 box']);
    expect(edited(bytes, [edit]).changed).toEqual(['1 box', '1 mask']);
  });

  it('stays a live shape at another place', () => {
    const { after, changed } = move(2, 6, 8);
    expect(changed).toEqual(['2 box', '2 vmsk', '2 vogk']);
    const reader = new Reader(blockOf(recordOf(after, 2), 'vogk')!.content);
    reader.skip(4);
    const numbers = [...numbersIn(readDescriptor(reader))].map(
      ({ path, field }) => [path.at(-1), field.value] as const,
    );
    expect(Object.fromEntries(numbers)).toMatchObject({
      ...{ 'Top ': 13, Left: 11, Btom: 23, Rght: 31 },
      ...{ tx: 9, ty: 12, xx: 1, yy: 1 },
    });
  });

  it('moves the points of a path as far as the pixels', () => {
    const { after } = move(2, 6, 8);
    const first = (bytes: Uint8Array) => {
      const reader = new Reader(blockOf(recordOf(bytes, 2), 'vmsk')!.content);
      reader.skip(8);
      while (reader.u16() !== 1) reader.skip(24);
      return [(reader.i32() / 2 ** 24) * 40, (reader.i32() / 2 ** 24) * 60];
    };
    const [[top, left], [oldTop, oldLeft]] = [first(after), first(document)] as [
      number[],
      number[],
    ];
    expect(top! - oldTop!).toBeCloseTo(8, 4);
    expect(left! - oldLeft!).toBeCloseTo(6, 4);
  });

  it('stays a smart object with its corners at the new place', () => {
    const { after, changed } = move(3, -4, 5);
    expect(changed.filter((part) => !/^3 (box|SoLd|PlLd)$/.test(part))).toEqual([]);
    const corners = (bytes: Uint8Array) =>
      (
        readPlaced(blockOf(recordOf(bytes, 3), 'SoLd')!.content).fields.get('Trnf')!.value as {
          value: number;
        }[]
      ).map(({ value }) => value);
    expect(corners(document)).toEqual([10, 10, 30, 10, 30, 20, 10, 20]);
    expect(corners(after)).toEqual([6, 15, 26, 15, 26, 25, 6, 25]);
  });

  it('takes everything in a group along', () => {
    const { after, changed } = move(4, 1, 2);
    expect(changed).toEqual(['5 box', '6 box', '6 vmsk', '6 vogk']);
    expect(recordOf(after, 5).box).toMatchObject({ left: 4, top: 2 });
  });

  it('is the same bytes again after moving back', () => {
    const away = edited(
      document,
      [1, 2, 3, 4].map((id) => ({ type: 'move', id, dx: 15, dy: 20 })),
    );
    const back = edited(
      away.after,
      [1, 2, 3, 4].map((id) => ({ type: 'move', id, dx: -15, dy: -20 })),
    );
    expect(changedParts(document, back.after)).toEqual([]);
  });

  it('refuses parts of pixels and what is not understood', () => {
    expect(() => move(1, 0.5, 0)).toThrow('whole pixels');
    const withBlock = (key: string) => {
      const file = readStructure(document);
      setBlock(file.records[0]!, key, new Uint8Array(4));
      return joined(writeStructure(file));
    };
    const edit = { type: 'move' as const, id: 1, dx: 1, dy: 1 };
    expect(() => edited(withBlock('artb'), [edit])).toThrow('Artboards');
    expect(() => edited(withBlock('FXid'), [edit])).toThrow('filters');
    const live = structuredClone(shape);
    live.vectorOrigination.keyDescriptorList[0]!.keyOriginType = 7;
    expect(() => edited(makeDocument([box(1, 0, live)]), [edit])).toThrow('Live shapes');
  });
});

describe('a smart object that is resized', () => {
  const pixels = { x: 20, y: 20, width: 2, height: 1, data: new Uint8ClampedArray(8).fill(200) };

  it('keeps being one', () => {
    const matrix = [2, 0, 0, 2, 0, 0] as const;
    const { after } = edited(document, [{ type: 'transform', id: 3, matrix, pixels }]);
    const { fields } = readPlaced(blockOf(recordOf(after, 3), 'SoLd')!.content);
    const corners = (fields.get('Trnf')!.value as { value: number }[]).map(({ value }) => value);
    expect(corners).toEqual([20, 20, 60, 20, 60, 40, 20, 40]);
    expect(layersOf(after).get('Layer 3')?.box).toMatchObject({
      x: 20,
      y: 20,
      width: 2,
      height: 1,
    });
  });

  it('is refused for other layers and with a mask', () => {
    const matrix = [2, 0, 0, 2, 0, 0] as const;
    const resize = (bytes: Uint8Array, id: number) => () =>
      edited(bytes, [{ type: 'transform', id, matrix, pixels }]);
    expect(resize(document, 5)).toThrow('Only texts and smart objects');
    const masked = makeDocument([box(1, 0, { ...placed, mask, maskPaint: () => 9 })]);
    expect(resize(masked, 1)).toThrow('with a mask');
  });
});
