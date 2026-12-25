import { canHold, cargoOf, isOpen } from '@design-studio/editor-engine';
import type { SceneGraph } from '@design-studio/scene';

export type LayerRow = { id: string; depth: number; hasChildren: boolean; isExpanded: boolean };
export type DropTarget = {
  parentId: string | null;
  /** The position among the layers of the parent that are not being moved, back to front. */
  index: number;
  row: string;
  place: 'before' | 'after' | 'inside';
};

/** The rows of the layer list: frontmost first, with the children of open layers below them. */
export function layerRows(scene: SceneGraph, expanded: ReadonlySet<string>): LayerRow[] {
  const rows: LayerRow[] = [];
  const visit = (ids: readonly string[], depth: number) => {
    for (let index = ids.length - 1; index >= 0; index -= 1) {
      const id = ids[index]!;
      const children = scene.childrenOf(id);
      const isExpanded = children.length > 0 && expanded.has(id);
      rows.push({ id, depth, hasChildren: children.length > 0, isExpanded });
      if (isExpanded) visit(children, depth + 1);
    }
  };
  visit(scene.topLevel(), 0);
  return rows;
}

/**
 * Finds where dragged layers go. `ratio` is how far down the row the pointer is. The middle of a
 * container means inside it; elsewhere the layers go in front of or behind the row.
 */
export function dropTargetAt(
  scene: SceneGraph,
  { id, isExpanded }: LayerRow,
  ratio: number,
  dragged: readonly string[],
): DropTarget | undefined {
  const node = scene.getNode(id);
  const moving = new Set(dragged);
  if (!node || scene.isWithin(id, moving)) return undefined;
  const others = (parentId: string | null) =>
    scene.childrenOf(parentId).filter((child) => !moving.has(child));
  const cargo = cargoOf(scene, dragged);
  const isContainer = (isOpen(node) || node.type === 'GROUP') && canHold(scene, id, cargo);
  const isInside = isContainer && ratio > 0.25 && ratio < 0.75;
  // Below an open container is the place of its first child.
  if (isInside || (isContainer && isExpanded && ratio >= 0.75))
    return { parentId: id, index: others(id).length, row: id, place: 'inside' };
  const parentId = node.parentId ?? scene.pageId;
  if (!canHold(scene, parentId, cargo)) return undefined;
  const at = others(parentId).indexOf(id);
  const isBefore = ratio < 0.5;
  return { parentId, index: isBefore ? at + 1 : at, row: id, place: isBefore ? 'before' : 'after' };
}
