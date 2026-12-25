import type { NodeTree } from '@design-studio/document';
import { picturePaint } from '@design-studio/editor-engine';
import { unionRect, type DesignNode, type Rect } from '@design-studio/psd-io';

/** A picture in the store of the design files, and where its pixels belong in the document. */
export type StoredPicture = Rect & { hash: string };
type Box = { x: number; y: number };

const boxOf = ({ properties: { bounds } }: NodeTree) => bounds as Rect;

/** Counts places from the corner of what is around a layer, as design files do. */
function relativeTo(corner: Box, tree: NodeTree): NodeTree {
  const { x, y, width, height } = boxOf(tree);
  const bounds = { x: x - corner.x, y: y - corner.y, width, height };
  return {
    ...tree,
    properties: { ...tree.properties, bounds },
    ...(tree.children && { children: tree.children.map((child) => relativeTo({ x, y }, child)) }),
  };
}

/**
 * Turns nodes into layers of a design file, with places that count from the corner of the
 * document. Nodes without a picture and groups without layers are left out.
 */
export function toTrees(
  nodes: readonly DesignNode[],
  pictureOf: (node: DesignNode) => StoredPicture | undefined,
): NodeTree[] {
  /** Here all places still count from the corner of the document. */
  const convert = (node: DesignNode): NodeTree[] => {
    const { name, visible, locked, opacity } = node;
    const look = { name, visible, locked, opacity };
    if (node.children) {
      const children = node.children.flatMap(convert);
      const bounds = children.reduce<Rect | undefined>(
        (all, child) => unionRect(all, boxOf(child)),
        undefined,
      );
      return bounds ? [{ type: 'GROUP', properties: { ...look, bounds }, children }] : [];
    }
    const picture = pictureOf(node);
    if (!picture) return [];
    const { hash, x, y, width, height } = picture;
    const bounds = { x, y, width, height };
    return [{ type: 'RECTANGLE', properties: { ...look, bounds, fills: [picturePaint(hash)] } }];
  };
  return nodes.flatMap(convert).map((tree) => relativeTo({ x: 0, y: 0 }, tree));
}

/** A frame the size of the document. It cuts off what is outside, like Photoshop does. */
export function toFrame(
  name: string,
  { width, height }: { width: number; height: number },
  children: NodeTree[],
): NodeTree {
  const bounds = { x: 0, y: 0, width, height };
  return { type: 'FRAME', properties: { name, bounds, clipContent: true }, children };
}
