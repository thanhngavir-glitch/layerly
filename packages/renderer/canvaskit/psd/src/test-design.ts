import type { DesignNode, PsdNode, Rect } from '@design-studio/psd-io';
import { blendMode, isolated, drawPixels, toImage, withPaint } from './canvaskit.js';
import { composeArea, type Composed, type ComposeOptions } from './compose.js';

/** Draws nodes the way an editor does that has no other means than those in its target. */
export function drawDesign(
  ck: any,
  nodes: readonly DesignNode[],
  area: Rect,
  image: ComposeOptions['image'],
): Composed {
  const made: any[] = [];
  const put = (canvas: any, node: DesignNode) => {
    if (!node.visible) return;
    const { x, y, width, height, blend, children, picture, opacity } = node;
    if (children) {
      const drawAll = () => children.forEach((child) => put(canvas, child));
      if (blend === 'pass through' && opacity >= 1) return drawAll();
      return isolated(ck, canvas, { blend: blendMode(ck, blend), alpha: opacity }, drawAll);
    }
    let pixels: any;
    let place = { x, y };
    if (picture?.kind === 'stored') pixels = image({ ...node, ...picture });
    else if (picture) {
      const isVisible = ({ visible }: PsdNode) => visible;
      const merged = composeArea(ck, picture.nodes, node, { image, isVisible });
      if (!merged) return;
      if (merged.width !== width || merged.height !== height) throw new Error('Wrong size');
      place = merged;
      made.push((pixels = toImage(ck, merged)));
    }
    withPaint(ck, { blend: blendMode(ck, blend) }, (paint) =>
      canvas.drawImage(pixels, place.x, place.y, paint),
    );
  };
  const pixels = drawPixels(ck, area, (canvas) => nodes.forEach((node) => put(canvas, node)));
  for (const each of made) each.delete();
  return { ...pixels, x: area.x, y: area.y };
}
