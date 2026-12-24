import type { Point, Rect } from './index.js';

/** Start, two control points, end. */
export type Cubic = [Point, Point, Point, Point];
export const FLATTEN_STEPS = 16;

export function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function plus(a: Point, b: Point, times = 1): Point {
  return { x: a.x + b.x * times, y: a.y + b.y * times };
}

export function minus(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function lengthOf({ x, y }: Point): number {
  return Math.hypot(x, y);
}

/** A straight line whose parameter runs evenly from one end to the other. */
export function straightCubic(a: Point, b: Point): Cubic {
  return [a, lerp(a, b, 1 / 3), lerp(a, b, 2 / 3), b];
}

export function splitCubic([a, b, c, d]: Cubic, t: number): [Cubic, Cubic] {
  const [ab, bc, cd] = [lerp(a, b, t), lerp(b, c, t), lerp(c, d, t)];
  const [abc, bcd] = [lerp(ab, bc, t), lerp(bc, cd, t)];
  const middle = lerp(abc, bcd, t);
  return [
    [a, ab, abc, middle],
    [middle, bcd, cd, d],
  ];
}

export function cubicAt([a, b, c, d]: Cubic, t: number): Point {
  const s = 1 - t;
  const [wa, wb, wc, wd] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return {
    x: wa * a.x + wb * b.x + wc * c.x + wd * d.x,
    y: wa * a.y + wb * b.y + wc * c.y + wd * d.y,
  };
}

/** The direction and speed at `t`. */
export function cubicVelocity([a, b, c, d]: Cubic, t: number): Point {
  const s = 1 - t;
  const [wa, wb, wc] = [3 * s * s, 6 * s * t, 3 * t * t];
  return {
    x: wa * (b.x - a.x) + wb * (c.x - b.x) + wc * (d.x - c.x),
    y: wa * (b.y - a.y) + wb * (c.y - b.y) + wc * (d.y - c.y),
  };
}

export function flattenCubic(curve: Cubic, steps = FLATTEN_STEPS): Point[] {
  return Array.from({ length: steps + 1 }, (_, step) => cubicAt(curve, step / steps));
}

/** The smallest upright box around the curve itself, which can be smaller than its control points. */
export function cubicBounds(curve: Cubic): Rect {
  const extent = (axis: 'x' | 'y'): [number, number] => {
    const [a, b, c, d] = curve.map((point) => point[axis]) as [number, number, number, number];
    const values = [a, d];
    for (const t of rootsOf(3 * (d - 3 * c + 3 * b - a), 6 * (c - 2 * b + a), 3 * (b - a)))
      if (t > 0 && t < 1) values.push(cubicAt(curve, t)[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [[left, right], [top, bottom]] = [extent('x'), extent('y')];
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Where `a t² + b t + c` is zero. */
function rootsOf(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < 1e-9) return Math.abs(b) < 1e-9 ? [] : [-c / b];
  const inside = b * b - 4 * a * c;
  if (inside < 0) return [];
  const root = Math.sqrt(inside);
  return [(-b + root) / (2 * a), (-b - root) / (2 * a)];
}

/** The place on the curve that is closest to a point. */
export function nearestOnCubic(curve: Cubic, point: Point): { t: number; distance: number } {
  const distanceAt = (t: number) => lengthOf(minus(cubicAt(curve, t), point));
  const steps = FLATTEN_STEPS * 2;
  let best = { t: 0, distance: Infinity };
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    const distance = distanceAt(t);
    if (distance < best.distance) best = { t, distance };
  }
  for (let reach = 1 / steps / 2; reach > 1e-5; reach /= 2)
    for (const t of [best.t - reach, best.t + reach]) {
      if (t < 0 || t > 1) continue;
      const distance = distanceAt(t);
      if (distance < best.distance) best = { t, distance };
    }
  return best;
}
