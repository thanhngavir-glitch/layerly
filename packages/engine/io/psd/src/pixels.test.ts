import { describe, expect, it } from 'vitest';
import { crop, intersectRect, unionRect, visibleBounds, type Pixels } from './pixels.js';

function picture(rows: string[]): Pixels {
  const data = new Uint8ClampedArray(rows.length * rows[0]!.length * 4);
  rows
    .join('')
    .split('')
    .forEach((mark, index) => {
      if (mark !== '.') data.set([index, 0, 0, mark === '-' ? 1 : 255], index * 4);
    });
  return { width: rows[0]!.length, height: rows.length, data };
}

describe('trimming', () => {
  it('finds the box around the pixels, counting the faintest ones', () => {
    expect(visibleBounds(picture(['.....', '..#..', '-....', '.....']))).toEqual({
      x: 0,
      y: 1,
      width: 3,
      height: 2,
    });
    expect(visibleBounds(picture(['##', '##']))).toEqual({ x: 0, y: 0, width: 2, height: 2 });
    expect(visibleBounds(picture(['...', '..#']))).toEqual({ x: 2, y: 1, width: 1, height: 1 });
  });

  it('finds nothing in an empty picture', () => {
    expect(visibleBounds(picture(['...', '...']))).toBeUndefined();
    expect(visibleBounds({ width: 0, height: 0, data: new Uint8ClampedArray() })).toBeUndefined();
  });

  it('cuts out an area', () => {
    const cut = crop(picture(['....', '.##.', '.##.']), { x: 1, y: 1, width: 2, height: 2 });
    expect([cut.width, cut.height]).toEqual([2, 2]);
    expect([0, 4, 8, 12].map((at) => cut.data[at])).toEqual([5, 6, 9, 10]);
  });
});

describe('boxes', () => {
  it('joins and overlaps them', () => {
    const a = { x: 0, y: 0, width: 4, height: 4 };
    const b = { x: 2, y: -2, width: 4, height: 4 };
    expect(unionRect(a, b)).toEqual({ x: 0, y: -2, width: 6, height: 6 });
    expect(unionRect(undefined, b)).toBe(b);
    expect(intersectRect(a, b)).toEqual({ x: 2, y: 0, width: 2, height: 2 });
    expect(intersectRect(a, { x: 4, y: 0, width: 1, height: 1 })).toBeUndefined();
  });
});
