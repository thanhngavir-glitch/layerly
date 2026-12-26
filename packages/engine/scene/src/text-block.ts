import type { NodeProperties } from '@design-studio/document';
import { applyMatrix, type Size } from '@design-studio/geometry';
import type { Rgba, TextBlock, TextLook } from '@design-studio/renderer-api';
import { localTransform, tidy, type Placement } from './node-transform.js';

type TextProperties = Pick<
  NodeProperties,
  'characters' | 'styledRanges' | 'textStyle' | 'fills' | 'bounds' | 'textAutoResize'
>;

/** Everything needed to shape the text of a layer. */
export function textBlock(properties: TextProperties): TextBlock {
  const { characters, styledRanges, textStyle, fills, bounds, textAutoResize } = properties;
  const lookOf = (style: (typeof styledRanges)[number]['style'] = {}): TextLook => {
    const all = { ...textStyle, ...style };
    return {
      fontFamily: all.fontFamily,
      fontWeight: all.fontWeight,
      fontSize: all.fontSize,
      lineHeight: all.lineHeight,
      letterSpacing: tidy((all.fontSize * all.letterSpacing) / 100),
      color: flatten(style.fills ?? fills),
    };
  };
  const runs: TextBlock['runs'] = [];
  const add = (length: number, look: TextLook) => {
    if (length > 0) runs.push({ length, look });
  };
  let at = 0;
  for (const { start, end, style } of styledRanges) {
    add(start - at, lookOf());
    add(end - start, lookOf(style));
    at = end;
  }
  add(characters.length - at, lookOf());
  return {
    text: characters,
    runs: runs.length > 0 ? runs : [{ length: 0, look: lookOf() }],
    align: textStyle.textAlign,
    verticalAlign: textStyle.verticalAlign,
    box: { width: bounds.width, height: bounds.height },
    wraps: textAutoResize !== 'WIDTH_AND_HEIGHT',
  };
}

/** Text is painted once, so its colours are mixed into the one that they give together. */
function flatten(fills: NodeProperties['fills']): Rgba {
  let [r, g, b, a] = [0, 0, 0, 0];
  for (const { type, color, opacity, visible } of fills) {
    if (type !== 'SOLID' || !color || !visible) continue;
    const above = color.a * opacity;
    const together = above + a * (1 - above);
    if (together === 0) continue;
    const mix = (top: number, below: number) => (top * above + below * a * (1 - above)) / together;
    [r, g, b, a] = [mix(color.r, r), mix(color.g, g), mix(color.b, b), together];
  }
  return [r, g, b, a];
}

/**
 * Changes the size of a text and keeps the side in place where its lines start, so a centred text
 * grows in both directions. The top never moves, also when the layer is rotated.
 */
export function fitTo(
  properties: Placement & Pick<NodeProperties, 'textStyle'>,
  size: Size,
): NodeProperties['bounds'] {
  return fitSize(
    properties,
    size,
    { CENTER: 0.5, RIGHT: 1, LEFT: 0, JUSTIFIED: 0 }[properties.textStyle.textAlign],
  );
}

/** Changes the size of a layer. One place on its top edge stays, from 0 on the left to 1. */
export function fitSize(placement: Placement, size: Size, share = 0): NodeProperties['bounds'] {
  const { bounds } = placement;
  // The size may be the box of another layer, whose place has no say in this.
  const { width, height } = size;
  if (width === bounds.width && height === bounds.height) return bounds;
  const old = localTransform(placement);
  const fixed = applyMatrix(old, { x: bounds.width * share, y: 0 });
  const resized = localTransform({ ...placement, bounds: { ...bounds, width, height } });
  const moved = applyMatrix(resized, { x: width * share, y: 0 });
  return {
    width,
    height,
    x: tidy(bounds.x + fixed.x - moved.x),
    y: tidy(bounds.y + fixed.y - moved.y),
  };
}
