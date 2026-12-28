import { keyOf, type PlacedEffect } from '@design-studio/effects';
import type { PsdNode } from '@design-studio/psd-io';

export type TreeRow = {
  node: PsdNode;
  depth: number;
  isExpanded: boolean;
  /** The layer or a group around it is switched off. */
  isHidden: boolean;
};

/** An effect in the list, at the place where it is drawn. It is not a layer of the file. */
export type EffectRow = { placed: PlacedEffect; depth: number; isHidden: boolean };
export type ListRow = TreeRow | EffectRow;
export const isLayerRow = (row: ListRow): row is TreeRow => 'node' in row;

/**
 * Turns a place in the list into one among the layers alone, for dragging those. Over an effect it
 * is the border between the layers above and below.
 */
export function layerPosition(rows: readonly ListRow[], position: number): number {
  const at = Math.max(0, Math.floor(position));
  const before = rows.slice(0, at).filter(isLayerRow).length;
  const row = rows[at];
  if (!row || isLayerRow(row)) return before + (position - at);
  const next = rows.slice(at).find(isLayerRow);
  // The upper end of the next row, or else the lower end of the one before.
  return next?.depth === row.depth || before === 0 ? before + 0.01 : before - 0.01;
}

/** What the Layers panel shows, from front to back like Photoshop does. */
export function treeRows(
  nodes: readonly PsdNode[],
  expanded: ReadonlySet<number>,
  isVisible: (node: PsdNode) => boolean,
): TreeRow[] {
  return listRows(nodes, expanded, isVisible, []).filter(isLayerRow);
}

/** The same with the effects between the layers. `effects` are in order from back to front. */
export function listRows(
  nodes: readonly PsdNode[],
  expanded: ReadonlySet<number>,
  isVisible: (node: PsdNode) => boolean,
  effects: readonly PlacedEffect[],
): ListRow[] {
  const rows: ListRow[] = [];
  const places = new Map<string, PlacedEffect[]>();
  for (const placed of effects) {
    const key = keyOf(placed.slot);
    places.set(key, [placed, ...(places.get(key) ?? [])]);
  }
  const add = (
    siblings: readonly PsdNode[],
    depth: number,
    isInHidden: boolean,
    parentId?: number,
  ) => {
    for (let index = siblings.length; index >= 0; index -= 1) {
      for (const placed of places.get(keyOf({ parentId, index })) ?? [])
        rows.push({ placed, depth, isHidden: isInHidden || placed.effect.look.isHidden });
      const node = siblings[index - 1];
      if (!node) continue;
      const isExpanded = Boolean(node.children?.length) && expanded.has(node.id);
      const isHidden = isInHidden || !isVisible(node);
      rows.push({ node, depth, isExpanded, isHidden });
      if (isExpanded) add(node.children!, depth + 1, isHidden, node.id);
    }
  };
  add(nodes, 0, false);
  return rows;
}
