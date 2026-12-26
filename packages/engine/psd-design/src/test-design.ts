import { DocumentStore, type NodeInput } from '@design-studio/document';
import type { Baseline, PsdSiblings } from './baseline.js';
import { applyDraft, boxAround, type Draft, type DraftNode } from './draft.js';

export const HASH = 'a'.repeat(64);

/** A layer 10 pixels wide, with everything else as it is most of the time. */
export const layer = (id: number, x = 0, more: Partial<DraftNode> = {}): DraftNode => ({
  ...{ id, kind: 'layer', layerKind: 'pixel', name: `Layer ${id}` },
  ...{ visible: true, locked: false, opacity: 1, baked: 1 },
  ...{ box: { x, y: 0, width: 10, height: 10 }, picture: `picture-${id}` },
  ...{ members: [id], shown: [id], texts: [], leftOut: 0 },
  limits: { size: 'Only texts and smart objects can be resized.' },
  ...more,
});

export const text = (id: number, words: string, more: Partial<DraftNode> = {}): DraftNode =>
  layer(id, 0, {
    ...{ layerKind: 'text', name: words, limits: {} },
    texts: [{ id, key: String(id), name: words, text: words, fonts: ['Some-Font'] }],
    ...more,
  });

export const group = (
  id: number,
  children: DraftNode[],
  more: Partial<DraftNode> = {},
): DraftNode => ({
  ...layer(id),
  ...{ kind: 'group', layerKind: 'group', limits: {}, children },
  ...{ picture: undefined, box: boxAround(children)! },
  ...more,
});

function siblingsOf(nodes: readonly DraftNode[], parent: number | null = null): PsdSiblings[] {
  const inside = nodes.flatMap(({ id, children }) => (children ? siblingsOf(children, id) : []));
  return [{ parent, ids: nodes.flatMap(({ members }) => members), clipped: [] }, ...inside];
}

export const draftOf = (nodes: DraftNode[], more: Partial<Draft> = {}): Draft => ({
  ...{ hash: HASH, size: { width: 100, height: 80 }, hasComps: false, nodes },
  siblings: siblingsOf(nodes),
  ...more,
});

/** A design file of a PSD, as the server makes it. */
export function openDesign(nodes: DraftNode[], more: Partial<Draft> = {}) {
  const store = new DocumentStore(1);
  const page = store.createNode('PAGE', undefined, { name: 'Page 1' });
  const baseline = applyDraft(store, draftOf(nodes, more), { page, name: 'Poster' });
  store.doc.commit();
  const nodeOf = (id: number) => baseline.entries.find((entry) => entry.id === id)!.node;
  const { frame } = baseline;
  return { store, page, baseline, frame, nodeOf };
}

/** Copies a layer the way the editor does. */
export function duplicate(store: DocumentStore, id: string, change: NodeInput = {}): string {
  const { type, properties } = store.getNode(id)!;
  const { ...input } = { ...properties, ...change };
  return store.createNode(type, store.parentOf(id)!, input);
}

export type Opened = { store: DocumentStore; baseline: Baseline };
