import {
  applyMatrix,
  flattenPath,
  pathBounds,
  transformRect,
  unionRects,
  type Point,
  type Rect,
} from '@design-studio/geometry';
import type { RenderNode } from '@design-studio/renderer-api';

/** Both the canvas and the exported files cut off corners that are more pointed than this. */
const MITER_LIMIT = 4;
/** Fine enough to be off by less than a tenth of a pixel on a large curve. */
const CURVE_STEPS = 96;

/** The world box of everything that the stroke of a layer covers. */
export function strokeBounds({ stroke, strokePath, path, transform }: RenderNode): Rect | undefined {
  const line = strokePath ?? path;
  if (!stroke || !line || stroke.align === 'INSIDE') return undefined;
  const reach = stroke.align === 'CENTER' ? stroke.width / 2 : stroke.width;
  const edge: Point[] = [];
  const boxes: (Rect | undefined)[] = [];
  for (const { points, closed } of flattenPath(line, CURVE_STEPS)) {
    const corners = points.filter((point, index) => !isSame(point, points[index - 1]));
    if (closed && corners.length > 1 && isSame(corners[0]!, corners.at(-1))) corners.pop();
    corners.forEach((corner, index) => {
      const before = corners[index - 1] ?? (closed ? corners.at(-1) : undefined);
      const after = corners[index + 1] ?? (closed ? corners[0] : undefined);
      const into = before && direction(before, corner);
      const out = after && direction(corner, after);
      for (const way of [into, out])
        if (way)
          edge.push(
            { x: corner.x - way.y * reach, y: corner.y + way.x * reach },
            { x: corner.x + way.y * reach, y: corner.y - way.x * reach },
          );
      const isEnd = !into || !out;
      if (isEnd ? stroke.cap === 'ROUND' : stroke.join === 'ROUND')
        boxes.push(circle(applyMatrix(transform, corner), reach));
      else if (isEnd && stroke.cap === 'SQUARE') {
        const way = into ?? (out && { x: -out.x, y: -out.y });
        if (way)
          for (const side of [-reach, reach])
            edge.push({
              x: corner.x + way.x * reach - way.y * side,
              y: corner.y + way.y * reach + way.x * side,
            });
      } else if (!isEnd && stroke.join === 'MITER') {
        const tip = { x: into.x - out.x, y: into.y - out.y };
        const spread = Math.hypot(tip.x, tip.y);
        // Half the angle of the corner decides how far the tip is away.
        const length = reach / Math.sqrt(Math.max(0, 1 - (spread / 2) ** 2));
        if (spread > 1e-6 && length <= reach * MITER_LIMIT)
          edge.push({
            x: corner.x + (tip.x / spread) * length,
            y: corner.y + (tip.y / spread) * length,
          });
      }
    });
  }
  if (edge.length > 0) boxes.push(boxAround(edge.map((point) => applyMatrix(transform, point))));
  if (stroke.head) boxes.push(transformRect(transform, pathBounds(stroke.head)));
  return unionRects(boxes.filter((box) => box !== undefined));
}

const isSame = (a: Point, b?: Point) => !!b && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
const circle = ({ x, y }: Point, radius: number): Rect => ({
  x: x - radius,
  y: y - radius,
  width: radius * 2,
  height: radius * 2,
});

function direction(from: Point, to: Point): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function boxAround(points: readonly Point[]): Rect {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
