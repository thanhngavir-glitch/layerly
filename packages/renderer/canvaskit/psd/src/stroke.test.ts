import { describe, expect, it } from 'vitest';
import { grow, shrink, type Coverage } from './stroke.js';

/** A row of pixels in the middle of an empty picture. */
function row(...values: number[]): Coverage {
  const width = values.length;
  const data = new Uint8Array(width * 9);
  data.set(values, width * 4);
  return { width, height: 9, data };
}
const middle = ({ width, data }: Coverage) => [...data.slice(width * 4, width * 5)];

describe('growing a shape for its stroke', () => {
  it('covers whole pixels up to exactly the radius', () => {
    expect(middle(grow(row(0, 0, 0, 0, 255, 0, 0, 0, 0), 2))).toEqual([
      0, 0, 255, 255, 255, 255, 255, 0, 0,
    ]);
  });

  it('moves a soft edge without making it softer or harder', () => {
    expect(middle(grow(row(0, 0, 0, 100, 255, 255, 255, 255, 255), 2)).slice(0, 4)).toEqual([
      0, 100, 255, 255,
    ]);
  });

  it('is round, not square', () => {
    const dot = row(0, 0, 0, 0, 255, 0, 0, 0, 0);
    const grown = grow(dot, 3).data;
    expect(grown[(4 - 3) * 9 + 4 - 3]).toBe(0);
    expect(grown[(4 - 2) * 9 + 4 - 2]).toBeGreaterThan(0);
  });

  it('leaves the shape alone when there is nothing to grow', () => {
    const shape = row(0, 100, 255, 100, 0);
    expect(grow(shape, 0).data).toEqual(shape.data);
  });

  it('shrinks by as much as it grows, also at the edge of the picture', () => {
    const full: Coverage = { width: 7, height: 7, data: new Uint8Array(49).fill(255) };
    const { data } = shrink(full, 2);
    expect([...data.slice(21, 28)]).toEqual([0, 0, 255, 255, 255, 0, 0]);
  });
});
