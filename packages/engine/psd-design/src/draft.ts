import {
  defaultNodeProperties,
  type DocumentStore,
  type NodeProperties,
  type NodeType,
} from '@design-studio/document';
import { identityMatrix, unionRect, type Rect } from '@design-studio/geometry';
import type { PsdNodeKind } from '@design-studio/psd-io';
import { stampOf, type Baseline, type PsdEntry, type PsdLimits, type PsdText } from './baseline.js';
import { compact, isSame, lookOf } from './properties.js';

/** A layer of a PSD as the design file is going to show it. Places count from the document. */
export type DraftNode = {
  id: number;
  kind: 'group' | 'layer' | 'merged';
  layerKind: PsdNodeKind;
  name: string;
  visible: boolean;
  locked: boolean;
  /** What the design file still has to apply, and what is in the picture already. */
  opacity: number;
  baked: number;
  box: Rect;
  /** The SHA-256 of the picture. */
  picture?: string;
  members: number[];
  shown: number[];
  texts: PsdText[];
  limits: PsdLimits;
  leftOut: number;
  children?: DraftNode[];
};

/** A version of a PSD, ready to be put into a design file. */
export type Draft = Pick<Baseline, 'hash' | 'size' | 'siblings' | 'background' | 'hasComps'> & {
  nodes: DraftNode[];
  problem?: string;
};

/**
 * Makes a frame show a version of a PSD, and returns what they have in common then. Layers that
 * were there already stay the same ones, so that comments and selections find them. Everything
 * else in the frame goes away. Without a frame, a new one is made on the page.
 */
export function applyDraft(
  store: DocumentStore,
  draft: Draft,
  target: { frame?: string; page: string; name: string; before?: Baseline },
): Baseline {
  const { hash, size, siblings, background, hasComps, problem } = draft;
  const isAlive = (id: string | undefined): id is string =>
    id !== undefined && store.getNode(id, false) !== undefined;
  const bounds = { x: 0, y: 0, ...size };
  const frame = isAlive(target.frame)
    ? target.frame
    : store.createNode('FRAME', target.page, { name: target.name, bounds, clipContent: true });
  const { x, y, width, height } = store.getNode(frame, false)!.properties.bounds;
  if (width !== size.width || height !== size.height)
    store.setProperty(frame, 'bounds', { x, y, ...size });

  const known = new Map<string, string>();
  if (!problem)
    for (const { id, node, type } of target.before?.entries ?? [])
      if (isAlive(node) && store.typeOf(node) === type) known.set(`${type} ${id}`, node);
  const used = new Set<string>();
  const entries: PsdEntry[] = [];
  const from = stampOf(hash);

  const put = (
    nodes: readonly DraftNode[],
    parent: { node: string; id: number | null; box: Rect },
  ) => {
    nodes.forEach((draftNode, index) => {
      const { id, kind, name, visible, locked, opacity, box, picture, texts, children } = draftNode;
      const type: NodeType = kind === 'group' ? 'GROUP' : 'RECTANGLE';
      const link = {
        ...{ id, from, box },
        ...(texts.length > 0 && {
          texts: Object.fromEntries(texts.map((text) => [text.key, text.text])),
        }),
      };
      const properties: Partial<NodeProperties> = {
        ...{ name, visible, locked, opacity },
        bounds: { ...box, x: box.x - parent.box.x, y: box.y - parent.box.y },
        ...(picture && { fills: [pictureFill(picture)] }),
        ...(kind !== 'group' && !problem && { psdLayer: link }),
      };
      const old = known.get(`${type} ${id}`);
      const node = old ?? store.createNode(type, parent.node, properties);
      used.add(node);
      if (old) {
        resetTo(store, old, properties);
        if (store.parentOf(old) !== parent.node || store.getChildren(parent.node)[index] !== old)
          store.moveNode(old, parent.node, index);
      } else if (store.getChildren(parent.node)[index] !== node)
        store.moveNode(node, parent.node, index);
      const { layerKind, baked, members, shown, limits, leftOut } = draftNode;
      entries.push({
        ...{ id, link: id, node, kind, layerKind, parent: parent.id, members, shown },
        ...{ visible, locked, opacity: baked, texts, limits, leftOut, type },
        moved: { [from]: identityMatrix() },
        properties: compact(properties),
      });
      if (children) put(children, { node, id, box });
    });
  };
  put(draft.nodes, { node: frame, id: null, box: { x: 0, y: 0, width: 0, height: 0 } });
  const removeRest = (parent: string) => {
    for (const child of store.getChildren(parent))
      if (used.has(child)) removeRest(child);
      else store.deleteNode(child);
  };
  removeRest(frame);
  return {
    ...{ hash, frame, size, siblings, background, hasComps },
    frameProperties: compact(store.getNode(frame, false)!.properties),
    entries: problem ? [] : entries,
    ...(problem && { problem, look: lookOf(store, frame, true) }),
  };
}

/** Changes a layer so that nothing about it is different from what is wanted. */
function resetTo(store: DocumentStore, id: string, wanted: Partial<NodeProperties>): void {
  const target = { ...defaultNodeProperties(), ...wanted } as Record<string, unknown>;
  const now = store.getNode(id, false)!.properties as Record<string, unknown>;
  for (const key of new Set([...Object.keys(now), ...Object.keys(target)])) {
    if (isSame(now[key], target[key])) continue;
    const name = key as keyof NodeProperties;
    if (target[key] === undefined) store.clearProperty(id, name);
    else store.setProperty(id, name, target[key]);
  }
}

export const pictureFill = (imageHash: string): NodeProperties['fills'][number] => ({
  ...{ type: 'IMAGE', imageHash, scaleMode: 'FILL', opacity: 1 },
  ...{ blendMode: 'NORMAL', visible: true, stops: [] },
});

/** The box around everything in a group, which is how large design files show it. */
export const boxAround = (nodes: readonly { box: Rect }[]): Rect | undefined =>
  nodes.reduce<Rect | undefined>((all, { box }) => (all ? unionRect(all, box) : box), undefined);
