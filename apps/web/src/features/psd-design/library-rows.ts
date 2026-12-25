import { walkNodes, type PsdNode } from '@design-studio/psd-io';
import { treeRows, type TreeRow } from '../psd-viewer/tree-rows.js';

export type LibraryRow = TreeRow & {
  /** The group around a layer that was found, because names are often used many times. */
  group?: string;
};

/** Text to compare, without accents, so that typing them is not needed. */
export function searchKey(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().trim();
}

/** The layers of a file from front to back: as a tree, or only those whose name has the text. */
export function libraryRows(
  nodes: readonly PsdNode[],
  expanded: ReadonlySet<number>,
  query = '',
): LibraryRow[] {
  const isVisible = ({ visible }: PsdNode) => visible;
  const text = searchKey(query);
  if (!text) return treeRows(nodes, expanded, isVisible);
  return [...walkNodes(nodes)]
    .filter(({ node }) => searchKey(node.name).includes(text))
    .map(({ node, parents }) => ({
      node,
      depth: 0,
      isExpanded: false,
      isHidden: ![node, ...parents].every(isVisible),
      group: parents.at(-1)?.name,
    }))
    .reverse();
}
