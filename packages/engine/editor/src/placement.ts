import type { NodeProperties, NodeType } from '@design-studio/document';
import {
  applyMatrix,
  DEGREES,
  invertMatrix,
  mapNetwork,
  multiplyMatrix,
  networkBounds,
  rectFromPoints,
  translateMatrix,
  type Matrix,
  type Network,
  type Point,
  type Rect,
} from '@design-studio/geometry';
import {
  localTransform,
  normalizeDegrees,
  placementFor,
  tidy,
  type Placement,
  type SceneGraph,
} from '@design-studio/scene';

/** A copy of a node and everything inside it, taken when a gesture or command starts. */
export type Frozen = {
  id: string;
  type: NodeType;
  parentId: string | null;
  /** From the parent's coordinates to the world. */
  parentTransform: Matrix;
  transform: Matrix;
  box: Rect;
  properties: NodeProperties;
  children: Frozen[];
};
export type Patch = Partial<NodeProperties>;
export type Patches = Map<string, Patch>;
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function parentTransform(scene: SceneGraph, parentId: string | null): Matrix {
  return (parentId && scene.getNode(parentId)?.transform) || IDENTITY;
}

export function freeze(scene: SceneGraph, id: string): Frozen | undefined {
  const node = scene.getNode(id);
  if (!node) return undefined;
  return {
    id,
    type: node.type,
    parentId: node.parentId,
    parentTransform: parentTransform(scene, node.parentId),
    transform: node.transform,
    box: node.box,
    properties: node.properties,
    // What is inside of an instance follows from its component and its size.
    children: node.component
      ? []
      : node.children.map((child) => freeze(scene, child)).filter((child) => !!child),
  };
}

/** Mirrors a placement about a point given in the parent's coordinates. */
export function mirrorPlacement(
  { bounds, transform }: Placement,
  about: Point,
  horizontally: boolean,
  vertically: boolean,
): Placement {
  const [a, b, c, d, e, f] = transform.matrix;
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const turned = horizontally !== vertically ? -transform.rotation : transform.rotation;
  return {
    bounds: {
      ...bounds,
      x: tidy((horizontally ? 2 * about.x - center.x : center.x) - bounds.width / 2),
      y: tidy((vertically ? 2 * about.y - center.y : center.y) - bounds.height / 2),
    },
    transform: {
      ...transform,
      matrix: [horizontally ? -a : a, b, c, vertically ? -d : d, e, f],
      rotation: normalizeDegrees(turned),
    },
  };
}

/** The part of the look that grows along when a layer is scaled rather than resized. */
function scaledLook(properties: NodeProperties, factor: number): Patch {
  const { textStyle } = properties;
  return {
    cornerRadius: tidy(properties.cornerRadius * factor),
    cornerRadii: properties.cornerRadii.map((radius) => tidy(radius * factor)) as [
      number,
      number,
      number,
      number,
    ],
    strokes: properties.strokes.map((stroke) => ({
      ...stroke,
      weight: tidy(stroke.weight * factor),
      dashPattern: stroke.dashPattern.map((length) => tidy(length * factor)),
    })),
    textStyle: { ...textStyle, fontSize: Math.max(1, tidy(textStyle.fontSize * factor)) },
    ...(properties.styledRanges.length > 0
      ? {
          styledRanges: properties.styledRanges.map((range) => {
            const { fontSize } = range.style;
            if (!fontSize) return range;
            return { ...range, style: { ...range.style, fontSize: Math.max(1, tidy(fontSize * factor)) } };
          }),
        }
      : {}),
  };
}

export type StretchOptions = {
  /** Also scale strokes, corners, text and the layers inside frames. */
  withLook?: boolean;
  /** Where the centre of the node ends up, in the parent's coordinates. */
  center?: Point;
};

/**
 * Stretches a node along its own axes about `anchor`, given in the node's own coordinates.
 * Negative factors turn it over. The changes are written into `out`.
 */
export function stretch(
  node: Frozen,
  factor: Point,
  anchor: Point,
  out: Patches,
  { withLook = false, center }: StretchOptions = {},
): void {
  const { bounds, transform, points, vectorNetwork } = node.properties;
  const local = localTransform(node.properties);
  const grow = { x: Math.abs(factor.x), y: Math.abs(factor.y) };
  const middle = { x: bounds.width / 2, y: bounds.height / 2 };
  const [a, b, c, d, e, f] = transform.matrix;
  const matrix: Matrix = [factor.x < 0 ? -a : a, b, c, factor.y < 0 ? -d : d, e, f];
  const reach = (by: Point) =>
    applyMatrix(local, {
      x: anchor.x + (middle.x - anchor.x) * by.x,
      y: anchor.y + (middle.y - anchor.y) * by.y,
    });
  const scalesLook = withLook && node.type !== 'INSTANCE';
  const patch: Patch = scalesLook ? scaledLook(node.properties, Math.max(grow.x, grow.y)) : {};
  out.set(node.id, patch);
  if (factor.x < 0 || factor.y < 0) patch.transform = { ...transform, matrix };

  if (node.type === 'GROUP') {
    // A group is as large as its layers, so they are stretched and the group only turns over.
    for (const child of node.children) stretchInParent(child, grow, anchor, out, withLook);
    if (factor.x < 0 || factor.y < 0) {
      const pivot = reach({ x: Math.sign(factor.x) || 1, y: Math.sign(factor.y) || 1 });
      patch.bounds = {
        ...bounds,
        x: tidy(pivot.x - middle.x),
        y: tidy(pivot.y - middle.y),
      };
    }
    return;
  }
  const size = { width: tidy(bounds.width * grow.x), height: tidy(bounds.height * grow.y) };
  const target = center ?? reach(factor);
  patch.bounds = {
    ...size,
    x: tidy(target.x - size.width / 2),
    y: tidy(target.y - size.height / 2),
  };
  if (node.type === 'TEXT' && !withLook) {
    // A text stops following its content in the direction that it is resized in.
    const { textAutoResize } = node.properties;
    if (grow.y !== 1) patch.textAutoResize = 'NONE';
    else if (grow.x !== 1 && textAutoResize === 'WIDTH_AND_HEIGHT') patch.textAutoResize = 'HEIGHT';
  }
  if (points.length > 0)
    patch.points = points.map((point) => ({ x: tidy(point.x * grow.x), y: tidy(point.y * grow.y) }));
  if (vectorNetwork) {
    const network = mapNetwork(vectorNetwork, ({ x, y }) => ({ x: x * grow.x, y: y * grow.y }));
    const scale = withLook ? Math.max(grow.x, grow.y) : 1;
    patch.vectorNetwork = tidyNetwork(network, scale);
  }
  if (withLook)
    for (const child of node.children) stretchInParent(child, grow, { x: 0, y: 0 }, out, true);
}

/** Like `stretch`, but the axes and `anchor` belong to the parent. */
export function stretchInParent(
  node: Frozen,
  factor: Point,
  anchor: Point,
  out: Patches,
  withLook = false,
): void {
  const { bounds, transform } = node.properties;
  const grow = { x: Math.abs(factor.x), y: Math.abs(factor.y) };
  const cos = Math.cos(transform.rotation * DEGREES);
  const sin = Math.sin(transform.rotation * DEGREES);
  // Layers cannot be sheared, so a turned layer grows by how much each of its axes grows.
  const own = {
    x: tidyFactor(Math.hypot(cos * grow.x, sin * grow.y)),
    y: tidyFactor(Math.hypot(sin * grow.x, cos * grow.y)),
  };
  const center = {
    x: anchor.x + (bounds.x + bounds.width / 2 - anchor.x) * grow.x,
    y: anchor.y + (bounds.y + bounds.height / 2 - anchor.y) * grow.y,
  };
  const ownAnchor = applyMatrix(invertMatrix(localTransform(node.properties)), anchor);
  stretch(node, own, ownAnchor, out, { withLook, center });
  if (factor.x >= 0 && factor.y >= 0) return;
  const patch = out.get(node.id)!;
  const placement = {
    bounds: patch.bounds ?? bounds,
    transform: patch.transform ?? transform,
  };
  Object.assign(patch, mirrorPlacement(placement, anchor, factor.x < 0, factor.y < 0));
}

function tidyFactor(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

/** The properties of a line between two points given in the parent's coordinates. */
export function lineBetween(start: Point, end: Point): Pick<NodeProperties, 'bounds' | 'points'> {
  const box = rectFromPoints(start, end);
  const bounds = { x: tidy(box.x), y: tidy(box.y), width: tidy(box.width), height: tidy(box.height) };
  const inside = (point: Point) => ({ x: tidy(point.x - box.x), y: tidy(point.y - box.y) });
  return { bounds, points: [inside(start), inside(end)] };
}

/**
 * The properties of a layer with these points. They may lie anywhere in `frame`, which leads to
 * the coordinates of the parent; the layer gets the box that fits around them.
 */
export function fitNetwork(
  network: Network,
  frame: Matrix,
  { bounds, transform }: Placement,
): Placement & { vectorNetwork: NonNullable<NodeProperties['vectorNetwork']> } {
  const { x, y, width, height } = networkBounds(network);
  const size = { ...bounds, width: tidy(width), height: tidy(height) };
  const local = multiplyMatrix(frame, translateMatrix(x, y));
  return {
    ...placementFor(local, { bounds: size, transform }),
    vectorNetwork: tidyNetwork(
      mapNetwork(network, (point) => ({ x: point.x - x, y: point.y - y })),
    ),
  };
}

/** Rounds away noise and leaves out what is not set, because the document stores every key. */
function tidyNetwork(
  { vertices, segments, regions }: Network,
  scale = 1,
): NonNullable<NodeProperties['vectorNetwork']> {
  const place = ({ x, y }: Point) => ({ x: tidy(x), y: tidy(y) });
  return {
    vertices: vertices.map(({ id, mirroring, cornerRadius, ...point }) => ({
      id,
      ...place(point),
      ...(mirroring ? { mirroring } : {}),
      ...(cornerRadius ? { cornerRadius: tidy(cornerRadius * scale) } : {}),
    })),
    segments: segments.map((segment) => ({
      ...segment,
      tangentStart: place(segment.tangentStart),
      tangentEnd: place(segment.tangentEnd),
    })),
    regions,
  };
}
