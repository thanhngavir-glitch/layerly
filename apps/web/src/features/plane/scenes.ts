import type { DocumentStore } from '@design-studio/document';

/** A task can be linked to a frame on a page, also one that is in sections. */
export function isScene(store: DocumentStore, nodeId: string): boolean {
  let node = store.getNode(nodeId, false);
  if (node?.type !== 'FRAME') return false;
  while (node?.parentId) {
    node = store.getNode(node.parentId, false);
    if (node?.type !== 'SECTION') return node?.type === 'PAGE';
  }
  return false;
}
