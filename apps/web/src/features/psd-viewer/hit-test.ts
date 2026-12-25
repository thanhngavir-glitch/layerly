import type { PsdNode, PsdPicture, Rect } from '@design-studio/psd-io';

export type Point = { x: number; y: number };

export function contains(rect: Rect, { x, y }: Point): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
}

/** A visible node with everything it needs to be seen. `base` is what it is clipped to. */
function* shownAt(
  nodes: readonly PsdNode[],
  isVisible: (node: PsdNode) => boolean,
): Generator<{ node: PsdNode; base?: PsdNode }> {
  // From front to back.
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index]!;
    if (!isVisible(node)) continue;
    if (!node.clipped) {
      yield { node };
      continue;
    }
    let at = index;
    while (nodes[at]?.clipped) at -= 1;
    const base = nodes[at];
    if (base && isVisible(base)) yield { node, base };
  }
}

/** The pictures `hitTest` will look at, so that they can be loaded before. */
export function picturesAt(
  nodes: readonly PsdNode[],
  point: Point,
  isVisible: (node: PsdNode) => boolean,
): PsdPicture[] {
  const found: PsdPicture[] = [];
  const add = (picture?: PsdPicture) => picture && contains(picture, point) && found.push(picture);
  for (const { node } of shownAt(nodes, isVisible)) {
    add(node.picture);
    add(node.mask?.picture);
    if (node.children) found.push(...picturesAt(node.children, point, isVisible));
  }
  return found;
}

/**
 * The front layer that puts something on this pixel. `alphaAt` returns how solid a picture is
 * there. Pixels cut away by a mask or by the layer below do not count.
 */
export function hitTest(
  nodes: readonly PsdNode[],
  point: Point,
  isVisible: (node: PsdNode) => boolean,
  alphaAt: (picture: PsdPicture, point: Point) => number,
): PsdNode | undefined {
  const covers = (picture: PsdPicture) => contains(picture, point) && alphaAt(picture, point) > 0;
  const find = (node: PsdNode): PsdNode | undefined => {
    if (!node.children) return node.picture && covers(node.picture) ? node : undefined;
    const { mask } = node;
    if (mask) {
      const isInside = mask.picture !== undefined && contains(mask.picture, point);
      if (isInside ? !covers(mask.picture!) : mask.outside === 0) return undefined;
    }
    return hitTest(node.children, point, isVisible, alphaAt);
  };
  for (const { node, base } of shownAt(nodes, isVisible)) {
    if (base && !find(base)) continue;
    const hit = find(node);
    if (hit) return hit;
  }
  return undefined;
}
