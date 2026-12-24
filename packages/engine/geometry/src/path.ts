import type { PathCommand, PathData, Point, Rect } from './index.js';

export type Polyline = { points: Point[]; closed: boolean };
const CURVE_STEPS = 16;

/** Turns curves into short segments. As many as usual are precise enough for picking. */
export function flattenPath(path: PathData, curveSteps = CURVE_STEPS): Polyline[] {
  const lines: Polyline[] = [];
  let current: Polyline | undefined;
  let last: Point = { x: 0, y: 0 };
  const curveTo = (at: (t: number) => Point) => {
    for (let step = 1; step <= curveSteps; step += 1) current?.points.push(at(step / curveSteps));
  };
  for (const { command, values } of path.commands) {
    const point = (index: number): Point => ({ x: values[index]!, y: values[index + 1]! });
    if (command === 'M') {
      last = point(0);
      current = { points: [last], closed: false };
      lines.push(current);
    } else if (command === 'L') {
      last = point(0);
      current?.points.push(last);
    } else if (command === 'Q') {
      const [start, control, end] = [last, point(0), point(2)];
      curveTo((t) => mix(mix(start, control, t), mix(control, end, t), t));
      last = end;
    } else if (command === 'C') {
      const [start, first, second, end] = [last, point(0), point(2), point(4)];
      curveTo((t) => {
        const middle = mix(first, second, t);
        return mix(mix(mix(start, first, t), middle, t), mix(middle, mix(second, end, t), t), t);
      });
      last = end;
    } else if (current) {
      current.closed = true;
      last = current.points[0]!;
    }
  }
  return lines;
}

function mix(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function pointInPolylines(
  lines: Polyline[],
  point: Point,
  rule: PathData['windingRule'] = 'NONZERO',
): boolean {
  let winding = 0;
  for (const { points } of lines) {
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index]!;
      const b = points[(index + 1) % points.length]!;
      const upward = a.y <= point.y && b.y > point.y;
      const downward = a.y > point.y && b.y <= point.y;
      if (!upward && !downward) continue;
      const crossing = a.x + ((point.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (point.x < crossing) winding += upward ? 1 : -1;
    }
  }
  return rule === 'EVENODD' ? winding % 2 !== 0 : winding !== 0;
}

export function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared
    ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
    : 0;
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

export function distanceToPolylines(lines: Polyline[], point: Point): number {
  let best = Infinity;
  for (const { points, closed } of lines) {
    const segments = closed ? points.length : points.length - 1;
    if (points.length === 1) best = Math.min(best, distanceToSegment(point, points[0]!, points[0]!));
    for (let index = 0; index < segments; index += 1)
      best = Math.min(
        best,
        distanceToSegment(point, points[index]!, points[(index + 1) % points.length]!),
      );
  }
  return best;
}

/** Whether a convex polygon and an upright rectangle overlap. */
export function convexIntersectsRect(polygon: Point[], rect: Rect): boolean {
  const corners: Point[] = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
  const axes: Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }];
  polygon.forEach((point, index) => {
    const next = polygon[(index + 1) % polygon.length]!;
    axes.push({ x: point.y - next.y, y: next.x - point.x });
  });
  return axes.every((axis) => {
    const a = project(polygon, axis);
    const b = project(corners, axis);
    return a.min <= b.max && b.min <= a.max;
  });
}

function project(points: Point[], axis: Point): { min: number; max: number } {
  const values = points.map((point) => point.x * axis.x + point.y * axis.y);
  return { min: Math.min(...values), max: Math.max(...values) };
}

export function polygonPath(points: Point[]): PathData {
  const commands: PathCommand[] = points.map((point, index) => ({
    command: index === 0 ? 'M' : 'L',
    values: [point.x, point.y],
  }));
  return { windingRule: 'NONZERO', commands: [...commands, { command: 'Z', values: [] }] };
}
