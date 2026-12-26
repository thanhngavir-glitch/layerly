import {
  applyMatrix,
  DEGREES,
  invertMatrix,
  rectCorners,
  unionRects,
  type Matrix,
  type Point,
  type Rect,
} from '@design-studio/geometry';
import { isInsideInstance } from '@design-studio/document';
import { lineEnds, type SceneNode } from '@design-studio/scene';
import type { EditorController } from './controller.js';

/** The box that carries the handles. A single layer keeps its rotation. */
export type SelectionFrame = {
  nodes: SceneNode[];
  /** From the coordinates of `box` to the world. */
  transform: Matrix;
  box: Rect;
  /** Set when a single line is selected, which has a handle at each end instead. */
  line?: SceneNode;
  /** It cannot be resized or turned, so it has no handles. */
  isFixed: boolean;
};
export type Side = -1 | 0 | 1;
export type Handle =
  | { kind: 'resize'; x: Side; y: Side; cursor: string }
  | { kind: 'rotate'; cursor: 'rotate' }
  | { kind: 'line-end'; end: 0 | 1; cursor: 'pointer' };

const CORNER_REACH = 7;
const EDGE_REACH = 5;
const ROTATE_REACH = 24;

/**
 * Locked and hidden layers cannot be changed on the canvas, so they get no handles. Neither do
 * layers inside of an instance, which are where their component has them.
 */
export function selectionFrame(controller: EditorController): SelectionFrame | undefined {
  const nodes = controller.selectedNodes().filter((node) => node.visible && !node.locked && !isInsideInstance(node.id));
  if (nodes.length === 0) return undefined;
  const isFixed = nodes.some(({ id }) => controller.isFixed(id));
  if (nodes.length === 1) {
    const [node] = nodes as [SceneNode];
    return {
      nodes,
      isFixed,
      transform: node.transform,
      box: node.box,
      ...(node.type === 'LINE' ? { line: node } : {}),
    };
  }
  return { nodes, isFixed, transform: [1, 0, 0, 1, 0, 0], box: unionRects(nodes.map((n) => n.bounds))! };
}

export function lineEndsInWorld(line: SceneNode): [Point, Point] {
  const [start, end] = lineEnds(line.properties);
  return [applyMatrix(line.transform, start), applyMatrix(line.transform, end)];
}

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];

function resizeCursor(transform: Matrix, x: Side, y: Side): string {
  const angle = Math.atan2(
    transform[1] * x + transform[3] * y,
    transform[0] * x + transform[2] * y,
  );
  return RESIZE_CURSORS[(((Math.round(angle / (45 * DEGREES)) % 4) + 4) % 4)]!;
}

/** Which side of the box a coordinate belongs to. The reach shrinks inside small boxes. */
function sideAt(value: number, size: number, reach: number): Side {
  const inside = Math.min(reach, size / 4);
  if (value >= -reach && value <= inside) return -1;
  if (value >= size - inside && value <= size + reach) return 1;
  return 0;
}

export function handleAt(controller: EditorController, screen: Point): Handle | undefined {
  const frame = selectionFrame(controller);
  if (!frame || frame.isFixed) return undefined;
  const { camera } = controller;
  if (frame.line) {
    const ends = lineEndsInWorld(frame.line).map((end) => camera.worldToScreen(end));
    const distances = ends.map((end) => Math.hypot(end.x - screen.x, end.y - screen.y));
    const end = distances[1]! <= distances[0]! ? 1 : 0;
    return distances[end]! <= CORNER_REACH ? { kind: 'line-end', end, cursor: 'pointer' } : undefined;
  }
  const { zoom } = camera.value;
  const local = applyMatrix(invertMatrix(frame.transform), camera.screenToWorld(screen));
  const point = { x: (local.x - frame.box.x) * zoom, y: (local.y - frame.box.y) * zoom };
  const size = { x: frame.box.width * zoom, y: frame.box.height * zoom };

  const corner = {
    x: sideAt(point.x, size.x, CORNER_REACH),
    y: sideAt(point.y, size.y, CORNER_REACH),
  };
  if (corner.x && corner.y)
    return { kind: 'resize', ...corner, cursor: resizeCursor(frame.transform, corner.x, corner.y) };
  const along = (value: number, extent: number) => value >= 0 && value <= extent;
  const edge = {
    x: along(point.y, size.y) ? sideAt(point.x, size.x, EDGE_REACH) : 0,
    y: along(point.x, size.x) ? sideAt(point.y, size.y, EDGE_REACH) : 0,
  } as { x: Side; y: Side };
  if (edge.x || edge.y) {
    const side = edge.x ? { x: edge.x, y: 0 as Side } : { x: 0 as Side, y: edge.y };
    return { kind: 'resize', ...side, cursor: resizeCursor(frame.transform, side.x, side.y) };
  }
  const isOutside = !along(point.x, size.x) || !along(point.y, size.y);
  const nearCorner = rectCorners({ x: 0, y: 0, width: size.x, height: size.y }).some(
    (each) => Math.hypot(each.x - point.x, each.y - point.y) <= ROTATE_REACH,
  );
  return isOutside && nearCorner ? { kind: 'rotate', cursor: 'rotate' } : undefined;
}
