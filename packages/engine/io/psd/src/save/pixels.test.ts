import { describe, expect, it } from 'vitest';
import { openPsd } from '../read.js';
import { packRow, setMerged, unpackRow } from './pixels.js';
import { joined, readStructure, writeStructure } from './structure.js';
import { box, changedParts, makeDocument } from './test-parts.js';
import { setThumbnail, thumbnailSize } from './thumbnail.js';

describe('a packed row', () => {
  it.each([
    ['one value', [7]],
    ['equal values', Array.from({ length: 300 }, () => 9)],
    ['different values', Array.from({ length: 300 }, (_, at) => (at * 37) % 251)],
    ['pairs', [1, 1, 2, 2, 3, 4, 4, 4, 5, 5]],
    ['129 values', Array.from({ length: 129 }, (_, at) => (at < 128 ? at : 127))],
  ])('comes back with %s', (_, values) => {
    const row = Uint8Array.from(values);
    const packed = packRow(row);
    expect(unpackRow(packed, row.length)).toEqual(row);
    expect(packed.length).toBeLessThanOrEqual(row.length + Math.ceil(row.length / 128));
  });

  it('is refused when it has another width', () => {
    expect(() => unpackRow(packRow(new Uint8Array(5)), 6)).toThrow('damaged');
    expect(() => unpackRow(packRow(new Uint8Array(5)), 4)).toThrow('damaged');
  });
});

describe('the stored picture', () => {
  const [width, height] = [60, 40];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const isNew = (at: number) => at % width === 7 && at > width * 30;

  it.each([false, true])('gets only the pixels that are new (PSB: %s)', (isLarge) => {
    const bytes = makeDocument([box(1)], isLarge);
    const file = readStructure(bytes);
    const result = setMerged(file, { width, height, data }, isNew);
    expect(result).toEqual({ changed: 10, box: { x: 7, y: 30, width: 1, height: 10 } });
    const after = joined(writeStructure(file));
    expect(changedParts(bytes, after)).toEqual(['merged']);
    const [old, now] = [bytes, after].map((each) => openPsd(each).readComposite()!.data);
    for (let at = 0; at < width * height; at += 1)
      expect([...now!.subarray(at * 4, at * 4 + 4)]).toEqual(
        isNew(at) ? [255, 255, 255, 255] : [...old!.subarray(at * 4, at * 4 + 4)],
      );
  });

  it('stays the same bytes when nothing is new', () => {
    const file = readStructure(makeDocument([box(1)]));
    const { merged } = file;
    expect(setMerged(file, { width, height, data }, () => false)).toEqual({ changed: 0 });
    expect(file.merged).toBe(merged);
  });

  it('is refused with another size', () => {
    const file = readStructure(makeDocument([box(1)]));
    expect(() => setMerged(file, { width: 1, height: 1, data: data.slice(0, 4) }, isNew)).toThrow(
      'wrong size',
    );
  });
});

describe('the thumbnail', () => {
  it('keeps its size and gets another picture', () => {
    const file = readStructure(makeDocument([box(1)]));
    expect(thumbnailSize(file)).toBeUndefined();
    const content = new Uint8Array(40);
    [1, 30, 20].forEach((value, index) => (content[index * 4 + 3] = value));
    file.resources.push({ signature: '8BIM', id: 1036, name: new Uint8Array(2), content });
    expect(thumbnailSize(file)).toEqual({ width: 30, height: 20 });
    setThumbnail(file, Uint8Array.from([0xff, 0xd8, 1, 2, 3]));
    const after = readStructure(joined(writeStructure(file)));
    expect(thumbnailSize(after)).toEqual({ width: 30, height: 20 });
    const stored = after.resources.find(({ id }) => id === 1036)!.content;
    expect([...stored.subarray(28)]).toEqual([0xff, 0xd8, 1, 2, 3]);
    expect(new DataView(stored.buffer, stored.byteOffset).getUint32(12)).toBe(92);
  });
});
