import { describe, expect, it } from 'vitest';
import {
  applyMatrix,
  convexIntersectsRect,
  distanceToPolylines,
  flattenPath,
  invertMatrix,
  multiplyMatrix,
  pointInPolylines,
  polygonPath,
  rotateMatrix,
  translateMatrix,
} from './index.js';

describe('path picking', () => {
  const triangle = flattenPath(polygonPath([{ x: 50, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]));
  it('separates the inside of a triangle from the empty corners of its box', () => {
    expect(pointInPolylines(triangle, { x: 50, y: 60 })).toBe(true);
    expect(pointInPolylines(triangle, { x: 5, y: 5 })).toBe(false);
  });
  it('measures the distance to an open segment', () => {
    const line = flattenPath({
      windingRule: 'NONZERO',
      commands: [{ command: 'M', values: [0, 0] }, { command: 'L', values: [100, 0] }],
    });
    expect(distanceToPolylines(line, { x: 50, y: 3 })).toBeCloseTo(3);
    expect(distanceToPolylines(line, { x: 110, y: 0 })).toBeCloseTo(10);
  });
  it('detects overlap between a rotated box and a rectangle', () => {
    const diamond = [{ x: 50, y: 0 }, { x: 100, y: 50 }, { x: 50, y: 100 }, { x: 0, y: 50 }];
    expect(convexIntersectsRect(diamond, { x: 0, y: 0, width: 10, height: 10 })).toBe(false);
    expect(convexIntersectsRect(diamond, { x: 0, y: 0, width: 40, height: 40 })).toBe(true);
  });
});

it('inverts a rotated and translated matrix', () => {
  const matrix = multiplyMatrix(translateMatrix(30, -4), rotateMatrix(0.7));
  const point = applyMatrix(invertMatrix(matrix), applyMatrix(matrix, { x: 12, y: 34 }));
  expect(point.x).toBeCloseTo(12);
  expect(point.y).toBeCloseTo(34);
});
