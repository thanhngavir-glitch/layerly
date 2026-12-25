import { describe, expect, it } from 'vitest';
import { mergeStops, type Rgb } from './effects.js';

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [1, 1, 1];

describe('gradient stops', () => {
  it('puts color and opacity stops into one list', () => {
    const stops = mergeStops(
      [
        { location: 0, midpoint: 0.5, color: BLACK },
        { location: 1, midpoint: 0.5, color: WHITE },
      ],
      [
        { location: 0, midpoint: 0.5, opacity: 1 },
        { location: 0.25, midpoint: 0.5, opacity: 0 },
      ],
      false,
    );
    const at = (place: number) => stops.find((stop) => Math.abs(stop.at - place) < 1e-9)!;
    expect(at(0)).toEqual({ at: 0, color: BLACK, alpha: 1 });
    expect(at(0.25)).toEqual({ at: 0.25, color: [0.25, 0.25, 0.25], alpha: 0 });
    expect(at(1)).toEqual({ at: 1, color: WHITE, alpha: 0 });
  });

  it('moves the middle of two colors to the midpoint', () => {
    const stops = mergeStops(
      [
        { location: 0, midpoint: 0.5, color: BLACK },
        { location: 1, midpoint: 0.2, color: WHITE },
      ],
      [],
      false,
    );
    expect(stops.map(({ at }) => at)).toEqual([0, 0.2, 0.5, 1].filter((at) => at !== 0.5));
    expect(stops[1]!.color[0]).toBeCloseTo(0.5);
  });

  it('turns the list around when the gradient is reversed', () => {
    const stops = mergeStops(
      [
        { location: 0, midpoint: 0.5, color: BLACK },
        { location: 0.25, midpoint: 0.5, color: WHITE },
      ],
      [],
      true,
    );
    expect(stops[0]).toMatchObject({ at: 0, color: WHITE });
    expect(stops.at(-1)).toMatchObject({ at: 1, color: BLACK });
    expect(stops.map(({ at }) => at)).toEqual([...stops.map(({ at }) => at)].sort((a, b) => a - b));
  });
});

describe('smooth gradients', () => {
  const ends = [
    { location: 0, midpoint: 0.5, color: BLACK },
    { location: 1, midpoint: 0.5, color: WHITE },
  ];

  it('eases in and out, and keeps the ends and the middle', () => {
    const stops = mergeStops(ends, [], false, 1);
    const at = (place: number) => stops.find((stop) => Math.abs(stop.at - place) < 1e-9)!.color[0];
    expect([at(0), at(0.5), at(1)].map((value) => +value.toFixed(6))).toEqual([0, 0.5, 1]);
    expect(at(0.25)).toBeLessThan(0.25);
    expect(at(0.75)).toBeGreaterThan(0.75);
  });

  it('stays straight without smoothness', () => {
    expect(mergeStops(ends, [], false, 0)).toHaveLength(2);
  });
});
