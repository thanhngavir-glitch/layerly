import type { NodeProperties, NodeType } from '@design-studio/document';
import {
  outlineNetwork,
  polygonPath,
  type PathCommand,
  type PathData,
  type Point,
  type Size,
} from '@design-studio/geometry';
import type { Paint, RenderStroke, Rgba } from '@design-studio/renderer-api';

/** How far control points sit along a quarter circle. */
const KAPPA = 0.5522847498;
const RECTANGULAR: ReadonlySet<NodeType> = new Set([
  'FRAME',
  'SECTION',
  'RECTANGLE',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'STICKY',
  'TEXT',
]);

export function isContainer(type: NodeType): boolean {
  return type === 'FRAME' || type === 'SECTION' || type === 'COMPONENT' || type === 'INSTANCE';
}

/** Top left, top right, bottom right, bottom left, limited so that corners never overlap. */
export function cornerRadii(properties: NodeProperties): [number, number, number, number] {
  const { width, height } = properties.bounds;
  const own = properties.cornerRadii as [number, number, number, number];
  const uniform = properties.cornerRadius as number;
  const limit = Math.min(width, height) / 2;
  const radii = own.some((radius) => radius > 0) ? own : [uniform, uniform, uniform, uniform];
  return radii.map((radius) => Math.max(0, Math.min(radius, limit))) as [
    number,
    number,
    number,
    number,
  ];
}

export function lineEnds(properties: NodeProperties): [Point, Point] {
  const points = properties.points as Point[];
  const { width, height } = properties.bounds;
  return [points[0] ?? { x: 0, y: 0 }, points[points.length - 1] ?? { x: width, y: height }];
}

/** What there is of a node to fill and to stroke, in its own coordinates. */
export type NodeOutline = {
  path: PathData;
  /** The lines to stroke when they are not simply the edge of `path`. */
  strokePath?: PathData;
  /** False when nothing is closed or every closed area was emptied. */
  hasArea: boolean;
  /** False when a stroke cannot lie inside or outside, because the lines have no such sides. */
  hasSides: boolean;
};

export function outlineForNode(
  type: NodeType,
  properties: NodeProperties,
): NodeOutline | undefined {
  const network = type === 'VECTOR' ? properties.vectorNetwork : undefined;
  if (!network) {
    const path = pathForNode(type, properties);
    return path && { path, hasArea: type !== 'LINE', hasSides: type !== 'LINE' };
  }
  const { area, strokes, isFilled, hasSides } = outlineNetwork(network);
  if (area.commands.length === 0) return { path: strokes, hasArea: false, hasSides: false };
  return { path: area, strokePath: strokes, hasArea: isFilled, hasSides };
}

/** The outline in the node's own coordinates. Groups and pages have none. */
export function pathForNode(type: NodeType, properties: NodeProperties): PathData | undefined {
  const { width, height } = properties.bounds;
  if (type === 'LINE') return linePath(properties);
  if (type === 'ELLIPSE') return ellipsePath(width, height);
  if (type === 'POLYGON' || type === 'STAR') return radialPath(type === 'STAR', properties);
  if (RECTANGULAR.has(type)) return roundedRectPath(width, height, cornerRadii(properties));
  if (properties.vectorNetwork) return outlineForNode(type, properties)?.path;
  return properties.path as PathData | undefined;
}

function ellipsePath(width: number, height: number): PathData {
  const [cx, cy] = [width / 2, height / 2];
  const [kx, ky] = [cx * KAPPA, cy * KAPPA];
  return {
    windingRule: 'NONZERO',
    commands: [
      { command: 'M', values: [cx, 0] },
      { command: 'C', values: [cx + kx, 0, width, cy - ky, width, cy] },
      { command: 'C', values: [width, cy + ky, cx + kx, height, cx, height] },
      { command: 'C', values: [cx - kx, height, 0, cy + ky, 0, cy] },
      { command: 'C', values: [0, cy - ky, cx - kx, 0, cx, 0] },
      { command: 'Z', values: [] },
    ],
  };
}

function radialPath(star: boolean, properties: NodeProperties): PathData {
  const { width, height } = properties.bounds;
  const sides = Math.max(3, properties.sides as number);
  const count = star ? sides * 2 : sides;
  return polygonPath(
    Array.from({ length: count }, (_, index) => {
      const radius = star && index % 2 === 1 ? (properties.innerRadiusRatio as number) : 1;
      const angle = -Math.PI / 2 + (index / count) * Math.PI * 2;
      return {
        x: (width / 2) * (1 + Math.cos(angle) * radius),
        y: (height / 2) * (1 + Math.sin(angle) * radius),
      };
    }),
  );
}

function roundedRectPath(
  width: number,
  height: number,
  [tl, tr, br, bl]: [number, number, number, number],
): PathData {
  if (!tl && !tr && !br && !bl)
    return polygonPath([
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ]);
  const k = 1 - KAPPA;
  const commands: PathCommand[] = [
    { command: 'M', values: [tl, 0] },
    { command: 'L', values: [width - tr, 0] },
    { command: 'C', values: [width - tr * k, 0, width, tr * k, width, tr] },
    { command: 'L', values: [width, height - br] },
    { command: 'C', values: [width, height - br * k, width - br * k, height, width - br, height] },
    { command: 'L', values: [bl, height] },
    { command: 'C', values: [bl * k, height, 0, height - bl * k, 0, height - bl] },
    { command: 'L', values: [0, tl] },
    { command: 'C', values: [0, tl * k, tl * k, 0, tl, 0] },
    { command: 'Z', values: [] },
  ];
  return { windingRule: 'NONZERO', commands };
}

function linePath(properties: NodeProperties): PathData {
  const [start, end] = lineEnds(properties);
  const commands: PathCommand[] = [
    { command: 'M', values: [start.x, start.y] },
    { command: 'L', values: [end.x, end.y] },
  ];
  const stroke = properties.strokes[0];
  if (stroke?.cap === 'ARROW_LINES') {
    const [left, right] = arrowWings(start, end, 5 + stroke.weight * 3, Math.PI / 4);
    commands.push(
      { command: 'M', values: [left.x, left.y] },
      { command: 'L', values: [end.x, end.y] },
      { command: 'L', values: [right.x, right.y] },
    );
  }
  return { windingRule: 'NONZERO', commands };
}

function arrowWings(start: Point, end: Point, length: number, spread: number): [Point, Point] {
  const back = Math.atan2(start.y - end.y, start.x - end.x);
  const wing = (angle: number): Point => ({
    x: end.x + Math.cos(angle) * length,
    y: end.y + Math.sin(angle) * length,
  });
  return [wing(back + spread), wing(back - spread)];
}

/** How far painting can reach beyond the geometry. */
export function strokeReach(type: NodeType, properties: NodeProperties): number {
  const stroke = properties.strokes[0];
  if (!stroke || stroke.weight <= 0) return 0;
  if (type === 'LINE') return 5 + stroke.weight * 4;
  const outside = stroke.align === 'INSIDE' ? 0 : stroke.align === 'OUTSIDE' ? 1 : 0.5;
  // Pointed corners stick out further than the stroke is wide.
  const pointed = type === 'STAR' || type === 'POLYGON' || type === 'VECTOR' ? 4 : 1.5;
  return stroke.weight * outside * pointed;
}

const PICTURE_COLOR: Rgba = [0.75, 0.75, 0.75, 1];

export function renderPaints(paints: NodeProperties['fills'], box: Size): Paint[] {
  return paints
    .filter((paint) => paint.visible !== false && (paint.opacity ?? 1) > 0)
    .map((paint) => ({
      color: paint.type === 'IMAGE' ? PICTURE_COLOR : rgba(paint.color),
      opacity: paint.opacity ?? 1,
      blendMode: paint.blendMode,
      ...(paint.type === 'IMAGE' && paint.imageHash
        ? {
            image: {
              hash: paint.imageHash,
              mode: paint.scaleMode ?? 'FILL',
              scale: paint.scale,
              transform: paint.transform,
              box: { width: box.width, height: box.height },
            },
          }
        : {}),
    }));
}

function rgba(color: { r: number; g: number; b: number; a?: number } | undefined): Rgba {
  return color ? [color.r, color.g, color.b, color.a ?? 1] : [0, 0, 0, 1];
}

export function renderStroke(
  type: NodeType,
  properties: NodeProperties,
  hasSides = type !== 'LINE',
): RenderStroke | undefined {
  const stroke = properties.strokes[0];
  if (!stroke) return undefined;
  const paints = renderPaints(stroke.paints ?? [], properties.bounds);
  if (paints.length === 0 || stroke.weight <= 0) return undefined;
  const result: RenderStroke = {
    paints,
    width: stroke.weight,
    align: hasSides ? (stroke.align ?? 'CENTER') : 'CENTER',
    cap: stroke.cap === 'ROUND' ? 'ROUND' : stroke.cap === 'SQUARE' ? 'SQUARE' : 'BUTT',
    join: stroke.join ?? 'MITER',
    dash: stroke.dashPattern ?? [],
  };
  if (type === 'LINE' && stroke.cap === 'ARROW_EQUILATERAL') {
    const [start, end] = lineEnds(properties);
    const [left, right] = arrowWings(start, end, 4 + stroke.weight * 4, Math.PI / 6);
    result.head = polygonPath([end, left, right]);
  }
  return result;
}
