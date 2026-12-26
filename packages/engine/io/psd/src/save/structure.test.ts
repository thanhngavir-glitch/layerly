import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findSamples, makeFlatPsd, makeHeader } from '../samples.js';
import { joined, readStructure, writeStructure } from './structure.js';
import { box, makeDocument } from './test-parts.js';

const again = (bytes: Uint8Array) => joined(writeStructure(readStructure(bytes)));
const isSame = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

const layers = [
  box(1),
  box(2, 3, {
    ...{ name: 'Lớp có mặt nạ', opacity: 0.4 },
    mask: { left: 0, top: 0, right: 7, bottom: 5 },
    maskPaint: (x) => x * 30,
  }),
  { id: 3, name: 'Nhóm', children: [box(4, 10), box(5, 12, { clipping: true })] },
];

describe('a file that is taken apart and put together', () => {
  it.each([false, true])('is the same bytes when nothing was changed (PSB: %s)', (isLarge) => {
    const bytes = makeDocument(layers, isLarge);
    expect(isSame(again(bytes), bytes)).toBe(true);
  });

  it('shares the memory of the file for everything large', () => {
    const bytes = makeDocument(layers);
    const file = readStructure(bytes);
    const shared = writeStructure(file).filter(({ buffer }) => buffer === bytes.buffer);
    for (const { data } of file.records
      .flatMap(({ channels }) => channels)
      .filter((c) => c.data.length))
      expect(shared).toContain(data);
    expect(shared).toContain(file.merged);
  });

  it.skipIf(findSamples().length === 0).each(findSamples())(
    '$code is the same bytes when nothing was changed',
    ({ path }) => {
      const bytes = new Uint8Array(readFileSync(path));
      expect(isSame(again(bytes), bytes)).toBe(true);
    },
  );

  it.each([
    ['CMYK', makeHeader(10, 10, 4), 'CMYK with 8 bits'],
    ['gray', makeHeader(10, 10, 1), 'with 8 bits'],
    ['16 bits', makeHeader(10, 10, 3, 16), 'RGB with 16 bits'],
    ['32 bits', makeHeader(10, 10, 3, 32), 'RGB with 32 bits'],
    ['no layers', makeFlatPsd(4, 4, [1, 2, 3, 255]), 'no layers'],
  ])('is refused with %s', (_, bytes, message) => {
    expect(() => readStructure(bytes)).toThrow(message);
  });

  it('is refused when its lists do not fit its layers', () => {
    const bytes = makeDocument([box(1), box(2)]);
    // Turns the list with two bytes for each layer into one that should have a single byte.
    const at = Buffer.from(bytes).indexOf(Buffer.from([0x38, 0x42, 0x49, 0x4d, 0x04, 0x02]));
    bytes[at + 5] = 0x30;
    expect(() => readStructure(bytes)).toThrow('do not fit');
  });

  it('is refused when it is cut off', () => {
    const bytes = makeDocument(layers);
    expect(() => readStructure(bytes.subarray(0, bytes.length / 3))).toThrow();
  });
});
