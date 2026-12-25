import type { PsdNode } from '@design-studio/psd-io';

export type TreeRow = {
  node: PsdNode;
  depth: number;
  isExpanded: boolean;
  /** The layer or a group around it is switched off. */
  isHidden: boolean;
};

/** What the Layers panel shows, from front to back like Photoshop does. */
export function treeRows(
  nodes: readonly PsdNode[],
  expanded: ReadonlySet<number>,
  isVisible: (node: PsdNode) => boolean,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const add = (siblings: readonly PsdNode[], depth: number, isInHidden: boolean) => {
    for (const node of [...siblings].reverse()) {
      const isExpanded = Boolean(node.children?.length) && expanded.has(node.id);
      const isHidden = isInHidden || !isVisible(node);
      rows.push({ node, depth, isExpanded, isHidden });
      if (isExpanded) add(node.children!, depth + 1, isHidden);
    }
  };
  add(nodes, 0, false);
  return rows;
}
