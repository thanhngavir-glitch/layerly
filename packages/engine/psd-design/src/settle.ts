import type { DocumentStore } from '@design-studio/document';
import { identityMatrix, multiplyMatrix } from '@design-studio/geometry';
import { stampOf, type Baseline, type PsdEntry, type PsdSiblings } from './baseline.js';
import { matrixIn } from './geometry.js';
import type { Ref } from './order.js';
import { copyRef, type Plan, type PlannedLayer } from './plan.js';
import { compact, lookOf } from './properties.js';

export type Saved = {
  /** The SHA-256 of the new PSD. */
  hash: string;
  /** The numbers of the new layers. Those that had nothing to see have none. */
  numberOf: (ref: Ref) => number | undefined;
  /** The layers of the new PSD. */
  siblings: PsdSiblings[];
};

/** What the design file and the PSD have in common after a plan was carried out. */
export function settle(
  store: DocumentStore,
  baseline: Baseline,
  plan: Plan,
  { hash, numberOf, siblings }: Saved,
): Baseline {
  const { frame } = baseline;
  const stamp = stampOf(hash);
  const settleLayer = (layer: PlannedLayer, index: number): PsdEntry => {
    const { node, refs, how, entry, change = identityMatrix() } = layer;
    const { type, properties } = store.getNode(node, false)!;
    const members = refs.flatMap((ref) => numberOf(ref) ?? []);
    const { name, visible, locked } = properties;
    const words = properties.psdLayer?.texts;
    const now = {
      ...{ node, members, visible, locked, type, properties: compact(properties) },
      parent: layer.parent === null ? null : numberOf(layer.parent)!,
    };
    const drawn = { look: lookOf(store, node), matrix: matrixIn(store, frame, node) };
    if (!entry) {
      // Without a number it still has to be known, so that it does not count as a change.
      const id = members[0] ?? -1 - index;
      return {
        ...now,
        ...{ id, link: id, kind: how === 'group' ? 'group' : 'drawn' },
        layerKind: how === 'group' || how === 'text' ? how : 'pixel',
        ...{ shown: members, opacity: 1, texts: [], limits: {}, leftOut: 0, moved: {} },
        ...(how !== 'group' && { drawn }),
      };
    }
    const renew = (id: number) => (how === 'copy' ? numberOf(copyRef(node, id))! : id);
    const moved = Object.entries(entry.moved).map(
      ([from, before]) => [from, multiplyMatrix(change, before)] as const,
    );
    return {
      ...entry,
      ...now,
      ...{ id: renew(entry.id), shown: entry.shown.map(renew) },
      texts: entry.texts.map((text) => ({
        ...text,
        id: renew(text.id),
        name: text.id === entry.id ? name : text.name,
        text: words?.[text.key] ?? text.text,
      })),
      moved: { ...Object.fromEntries(moved), [stamp]: identityMatrix() },
      ...(entry.drawn && { drawn }),
    };
  };
  const { background } = baseline;
  const isLeft = siblings.some(({ ids }) => ids.includes(background ?? -1));
  return {
    ...baseline,
    hash,
    frameProperties: compact(store.getNode(frame, false)!.properties),
    entries: plan.layers.map(settleLayer),
    siblings,
    background: isLeft ? background : undefined,
  };
}
