import { findNode, type Place, type PsdNode } from '@design-studio/psd-io';
import type { TreeRow } from './tree-rows.js';

export type DropMark = 'before' | 'after' | 'inside';
export type TreeDrop = { place: Place; row: number; mark: DropMark };

/**
 * Where dragged layers go. `position` is where the pointer is in the list, counted in rows. The
 * middle of a group means inside it; elsewhere they go in front of or behind the row.
 */
export function treeDropAt(
  nodes: readonly PsdNode[],
  rows: readonly TreeRow[],
  position: number,
  dragged: ReadonlySet<number>,
): TreeDrop | undefined {
  const at = Math.max(0, Math.floor(position));
  const row = rows[at];
  if (!row) {
    // Below the last row means behind everything.
    const [back] = nodes;
    return back && { place: { index: 0 }, row: back.id, mark: 'after' };
  }
  const { id, children } = row.node;
  const parents = findNode(nodes, id)!.parents;
  if ([id, ...parents.map((parent) => parent.id)].some((each) => dragged.has(each)))
    return undefined;
  const ratio = position - at;
  const isInside = children !== undefined && ratio > 0.25 && ratio < 0.75;
  // Below an open group is the place of its first layer.
  if (children && (isInside || (row.isExpanded && ratio >= 0.75)))
    return { place: { parentId: id, index: children.length }, row: id, mark: 'inside' };
  const parent = parents.at(-1);
  const index = (parent?.children ?? nodes).findIndex((node) => node.id === id);
  const isBefore = ratio < 0.5;
  return {
    place: { parentId: parent?.id, index: isBefore ? index + 1 : index },
    row: id,
    mark: isBefore ? 'before' : 'after',
  };
}
