import { cubicAt, cubicVelocity, lengthOf, minus, plus, type Cubic } from './bezier.js';
import type { Point } from './index.js';

const MAX_REFINEMENTS = 4;

/**
 * Turns a line drawn by hand into few smooth curves that stay within `tolerance` of it. This is
 * the method of Philip J. Schneider, "An Algorithm for Automatically Fitting Digitized Curves".
 */
export function fitCurves(drawn: readonly Point[], tolerance: number): Cubic[] {
  const points = drawn.filter((point, index) => {
    const previous = drawn[index - 1];
    return !previous || point.x !== previous.x || point.y !== previous.y;
  });
  if (points.length < 2) return [];
  return fit(points, unit(minus(points[1]!, points[0]!)), unit(minus(points.at(-2)!, points.at(-1)!)), tolerance);
}

function fit(points: Point[], from: Point, to: Point, tolerance: number): Cubic[] {
  const [first, last] = [points[0]!, points.at(-1)!];
  if (points.length === 2) {
    const reach = lengthOf(minus(last, first)) / 3;
    return [[first, plus(first, from, reach), plus(last, to, reach), last]];
  }
  let places = byLength(points);
  let worst = { error: Infinity, index: 0 };
  for (let round = 0; round <= MAX_REFINEMENTS; round += 1) {
    const curve = curveThrough(points, places, from, to);
    worst = worstOf(points, places, curve);
    if (worst.error <= tolerance) return [curve];
    // Far off curves do not get good enough by moving the places along them.
    if (worst.error > tolerance * 4) break;
    places = places.map((place, index) => refined(curve, points[index]!, place));
  }
  const middle = unit(minus(points[worst.index - 1]!, points[worst.index + 1]!));
  return [
    ...fit(points.slice(0, worst.index + 1), from, middle, tolerance),
    ...fit(points.slice(worst.index), { x: -middle.x, y: -middle.y }, to, tolerance),
  ];
}

/** How far along the line each point is, from 0 to 1. */
function byLength(points: Point[]): number[] {
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1)
    lengths.push(lengths[index - 1]! + lengthOf(minus(points[index]!, points[index - 1]!)));
  return lengths.map((length) => length / lengths.at(-1)!);
}

/** The curve with the given end directions that comes closest to all points together. */
function curveThrough(points: Point[], places: number[], from: Point, to: Point): Cubic {
  const [first, last] = [points[0]!, points.at(-1)!];
  let [aa, ab, bb, ra, rb] = [0, 0, 0, 0, 0];
  places.forEach((t, index) => {
    const s = 1 - t;
    const [near, far] = [3 * s * s * t, 3 * s * t * t];
    const [a, b] = [plus({ x: 0, y: 0 }, from, near), plus({ x: 0, y: 0 }, to, far)];
    const base = cubicAt([first, first, last, last], t);
    const rest = minus(points[index]!, base);
    aa += dot(a, a);
    ab += dot(a, b);
    bb += dot(b, b);
    ra += dot(rest, a);
    rb += dot(rest, b);
  });
  const determinant = aa * bb - ab * ab;
  const span = lengthOf(minus(last, first));
  let [near, far] =
    Math.abs(determinant) < 1e-12
      ? [0, 0]
      : [(ra * bb - rb * ab) / determinant, (aa * rb - ab * ra) / determinant];
  if (near < span * 1e-6 || far < span * 1e-6) near = far = span / 3;
  return [first, plus(first, from, near), plus(last, to, far), last];
}

function worstOf(points: Point[], places: number[], curve: Cubic): { error: number; index: number } {
  let worst = { error: 0, index: Math.floor(points.length / 2) };
  for (let index = 1; index < points.length - 1; index += 1) {
    const error = lengthOf(minus(cubicAt(curve, places[index]!), points[index]!));
    if (error > worst.error) worst = { error, index };
  }
  return worst;
}

/** One step of Newton's method towards the place on the curve that is closest to the point. */
function refined(curve: Cubic, point: Point, t: number): number {
  const [a, b, c, d] = curve;
  const away = minus(cubicAt(curve, t), point);
  const speed = cubicVelocity(curve, t);
  const s = 1 - t;
  const turn = {
    x: 6 * s * (c.x - 2 * b.x + a.x) + 6 * t * (d.x - 2 * c.x + b.x),
    y: 6 * s * (c.y - 2 * b.y + a.y) + 6 * t * (d.y - 2 * c.y + b.y),
  };
  const slope = dot(speed, speed) + dot(away, turn);
  return slope ? Math.max(0, Math.min(1, t - dot(away, speed) / slope)) : t;
}

function dot(a: Point, b: Point): number {
  return a.x * b.x + a.y * b.y;
}

function unit(vector: Point): Point {
  const length = lengthOf(vector);
  return length ? { x: vector.x / length, y: vector.y / length } : { x: 1, y: 0 };
}
