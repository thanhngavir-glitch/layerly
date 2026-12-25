import type { NodeProperties, NodeType } from '@design-studio/document';
import {
  identityMatrix,
  multiplyMatrix,
  outsetRect,
  transformRect,
  type Matrix,
  type PathData,
  type Polyline,
  type Rect,
} from '@design-studio/geometry';
import type { RenderNode, RenderScope, TextShaper } from '@design-studio/renderer-api';
import {
  cornerRadii,
  renderPaints,
  renderStroke,
  strokeReach,
  type NodeOutline,
} from './node-shape.js';
import { localTransform } from './node-transform.js';
import { fitTo, textBlock } from './text-block.js';

/** What a layer takes over from everything around it, together with what it adds itself. */
export type Derived = {
  transform: Matrix;
  visible: boolean;
  locked: boolean;
  scopes: readonly RenderScope[];
  childScopes: readonly RenderScope[];
};
/** What decides about where a layer is and what it passes on to the ones inside it. */
export type Placed = Pick<
  NodeProperties,
  'bounds' | 'transform' | 'visible' | 'locked' | 'opacity' | 'clipContent'
>;
/** The flattened lines are for picking and made when they are needed. */
export type Outline = NodeOutline & { lines?: Polyline[]; strokeLines?: Polyline[] };

export const ROOT: Derived = {
  transform: identityMatrix(),
  visible: true,
  locked: false,
  scopes: [],
  childScopes: [],
};

const PLAIN: ReadonlySet<NodeType> = new Set([
  'RECTANGLE',
  'FRAME',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
]);

export function deriveNode(
  parent: Derived,
  type: NodeType,
  properties: Placed,
  outline: () => PathData | undefined,
): Derived {
  const isPage = type === 'PAGE';
  const transform = isPage
    ? parent.transform
    : multiplyMatrix(parent.transform, localTransform(properties));
  let scopes = parent.childScopes;
  if (properties.opacity < 1 && !isPage)
    scopes = [...scopes, { kind: 'opacity', opacity: properties.opacity }];
  let childScopes = scopes;
  if (properties.clipContent && type !== 'GROUP' && !isPage) {
    const path = outline();
    if (path) childScopes = [...scopes, { kind: 'clip', path, transform }];
  }
  return {
    transform,
    visible: parent.visible && properties.visible,
    locked: parent.locked || properties.locked,
    scopes,
    childScopes,
  };
}

/** How a layer is painted. Nothing for a layer that is hidden or has no look of its own. */
export function renderNodeOf(
  id: string,
  type: NodeType,
  properties: NodeProperties,
  { visible, transform, scopes }: Derived,
  outline: Outline | undefined,
  shaper: TextShaper | undefined,
): RenderNode | undefined {
  if (!visible || type === 'PAGE' || type === 'GROUP') return undefined;
  const { width, height } = properties.bounds;
  const box = { x: 0, y: 0, width, height };
  return {
    id,
    ...(isPlainRectangle(type, properties)
      ? { shape: { kind: 'RECT', width, height } as const }
      : type === 'ELLIPSE'
        ? { shape: { kind: 'OVAL', width, height } as const }
        : {}),
    path: outline?.path,
    ...(outline?.strokePath ? { strokePath: outline.strokePath } : {}),
    fills: outline?.hasArea ? renderPaints(properties.fills, box) : [],
    stroke: renderStroke(type, properties, outline?.hasSides),
    transform,
    bounds: transformRect(transform, box),
    paintBounds: transformRect(
      transform,
      type === 'TEXT'
        ? textReach(properties, shaper)
        : outsetRect(box, strokeReach(type, properties)),
    ),
    scopes,
    ...(type === 'TEXT' ? { text: textBlock(properties) } : {}),
  };
}

/**
 * The size of a growing text follows from what it says, so everyone sees the same size even when
 * two people type at once and each stored the size that they saw.
 */
export function fitted(
  type: NodeType,
  properties: NodeProperties,
  shaper: TextShaper | undefined,
): NodeProperties {
  if (type !== 'TEXT' || !shaper || properties.textAutoResize === 'NONE') return properties;
  const size = shaper.measure(textBlock(properties));
  return { ...properties, bounds: fitTo(properties, size) };
}

/** Text can be longer than its box, and accents and slanted letters stick out a little. */
function textReach(properties: NodeProperties, shaper: TextShaper | undefined): Rect {
  const block = textBlock(properties);
  const { width, height } = block.box;
  const size = shaper?.measure(block) ?? block.box;
  const largest = Math.max(...block.runs.map(({ look }) => look.fontSize));
  const spare = Math.max(0, size.height - height);
  return outsetRect(
    { x: 0, y: -spare, width: Math.max(width, size.width), height: height + spare * 2 },
    largest / 2,
  );
}

function isPlainRectangle(type: NodeType, properties: NodeProperties): boolean {
  return PLAIN.has(type) && cornerRadii(properties).every((radius) => radius === 0);
}
