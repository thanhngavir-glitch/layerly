import type { SceneGraph } from '@design-studio/scene';
import { isLoose } from './containers.js';
import { Signal } from './signal.js';

export type SelectionState = { readonly nodeIds: string[]; readonly anchor?: string };

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export class SelectionModel extends Signal<SelectionState> {
  constructor() {
    super({ nodeIds: [] });
  }

  set(ids: readonly string[], anchor = ids[0]): void {
    const nodeIds = [...new Set(ids)];
    if (sameIds(nodeIds, this.value.nodeIds) && anchor === this.value.anchor) return;
    this.publish(nodeIds.length > 0 ? { nodeIds, anchor } : { nodeIds });
  }

  clear(): void {
    this.set([]);
  }

  has(id: string): boolean {
    return this.value.nodeIds.includes(id);
  }

  /** Selects one node, or adds or removes it when `additive`. */
  select(id: string, additive = false): void {
    if (!additive) this.set([id]);
    else if (this.has(id)) this.set(this.value.nodeIds.filter((other) => other !== id));
    else this.set([...this.value.nodeIds, id], id);
  }
}

/** Drops nodes that already move along because one of their ancestors is in the list. */
export function topmost(scene: SceneGraph, ids: readonly string[]): string[] {
  const all = new Set(ids);
  return ids.filter((id) => {
    const parent = scene.getNode(id)?.parentId;
    return parent !== undefined && (parent === null || !scene.isWithin(parent, all));
  });
}

/** Sorts nodes the way they are painted, back to front. */
export function inPaintOrder(scene: SceneGraph, ids: readonly string[]): string[] {
  const positions = new Map<string | null, Map<string, number>>();
  const positionOf = (id: string): number => {
    const parent = scene.getNode(id)?.parentId ?? scene.pageId;
    let siblings = positions.get(parent);
    if (!siblings) {
      siblings = new Map(scene.childrenOf(parent).map((child, index) => [child, index]));
      positions.set(parent, siblings);
    }
    return siblings.get(id) ?? -1;
  };
  const keys = new Map(ids.map((id) => [id, scene.pathTo(id).map(positionOf)]));
  return [...ids].sort((a, b) => {
    const [left, right] = [keys.get(a)!, keys.get(b)!];
    const shared = Math.min(left.length, right.length);
    for (let depth = 0; depth < shared; depth += 1)
      if (left[depth] !== right[depth]) return left[depth]! - right[depth]!;
    return left.length - right.length;
  });
}

/**
 * Decides which layer a click on `leaf` means. A click picks the outermost layer, but looks
 * through sections and one level into frames that sit directly on the page. The same goes for sets
 * and their components, but an instance is picked as a whole. Layers next to, or
 * inside the same parent as, the current selection can be picked directly.
 */
export function pickTarget(
  scene: SceneGraph,
  leaf: string,
  { deep = false, enter = false, selected = [] as readonly string[] } = {},
): string {
  if (deep) return leaf;
  const path = scene.pathTo(leaf);
  const last = path.length - 1;
  let level = 0;
  while (level < last && isLoose(scene.getNode(path[level]!)!)) level += 1;
  const outer = scene.getNode(path[level]!)?.type;
  if (level < last && (outer === 'FRAME' || outer === 'COMPONENT')) level += 1;
  for (const id of selected) {
    const parent = scene.getNode(id)?.parentId;
    const beside = parent ? path.indexOf(parent) : -1;
    if (beside >= 0) level = Math.max(level, Math.min(last, beside + 1));
    const own = path.indexOf(id);
    if (enter && own >= 0) level = Math.max(level, Math.min(last, own + 1));
  }
  return path[level] ?? leaf;
}
