import type { PsdNode } from '@design-studio/psd-io';
import type { Anchor, Effect } from './effect.js';

/** Between which layers something lies. `index` counts the layers of a group from the back. */
export type Slot = { parentId?: number; index: number };
type Placeable = Pick<Effect, 'id' | 'look'>;
export type PlacedEffect<T extends Placeable = Effect> = {
  effect: T;
  slot: Slot;
  /** The layer that the effect was tied to is not in the file any more. */
  isLost: boolean;
};
type Found = { node: PsdNode; path: string[]; siblings: readonly PsdNode[]; parent?: Found };

function* withPaths(nodes: readonly PsdNode[], parent?: Found): Generator<Found> {
  for (const node of nodes) {
    const found = { node, path: [...(parent?.path ?? []), node.name], siblings: nodes, parent };
    yield found;
    if (node.children) yield* withPaths(node.children, found);
  }
}
const isSamePath = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name, index) => name === b[index]);

/** Remembers a layer in a way that finds it again in the next version of the file. */
export function anchorTo(
  nodes: readonly PsdNode[],
  id: number,
  side: Anchor['side'],
): Anchor | undefined {
  const all = [...withPaths(nodes)];
  const found = all.find(({ node }) => node.id === id);
  if (!found) return undefined;
  const { path } = found;
  const nth = all.filter((other) => isSamePath(other.path, path)).indexOf(found);
  const { photoshopId } = found.node;
  return { side, path, nth, ...(photoshopId !== undefined && { photoshopId }) };
}

/** The layer that an effect is tied to, if it is still there. */
export const findAnchor = (nodes: readonly PsdNode[], anchor: Anchor): PsdNode | undefined =>
  search([...withPaths(nodes)], anchor)?.node;

/** By its number, else by its place, else by its name when no other layer has the same. */
function search(all: readonly Found[], { photoshopId, path, nth }: Anchor): Found | undefined {
  const isNumbered = all.some(({ node }) => node.photoshopId !== undefined);
  if (photoshopId !== undefined && isNumbered)
    return all.find(({ node }) => node.photoshopId === photoshopId);
  const there = all.filter((found) => isSamePath(found.path, path));
  if (there.length > 0) return there[nth] ?? there[0];
  const called = all.filter(({ node }) => node.name === path.at(-1));
  return called.length === 1 ? called[0] : undefined;
}

const slotIn = (parent: Found | undefined, index: number): Slot => ({
  ...(parent && { parentId: parent.node.id }),
  index,
});

/** A layer and those clipped to it are one stack, so an effect lies above or below all of it. */
function slotNextTo({ node, siblings, parent }: Found, side: Anchor['side']): Slot {
  let index = siblings.indexOf(node);
  if (side === 'below') while (index > 0 && siblings[index]!.clipped) index -= 1;
  else
    do index += 1;
    while (siblings[index]?.clipped);
  return slotIn(parent, index);
}

/** The place directly above or below a layer. */
export function slotBeside(
  nodes: readonly PsdNode[],
  id: number,
  side: Anchor['side'],
): Slot | undefined {
  const found = [...withPaths(nodes)].find(({ node }) => node.id === id);
  return found && slotNextTo(found, side);
}

/**
 * Finds the place of every effect between the layers, and puts them in order from back to front.
 * When somebody rearranged the layers, `original` is how they are in the file.
 */
export function placeEffects<T extends Placeable>(
  nodes: readonly PsdNode[],
  effects: readonly T[],
  original: readonly PsdNode[] = nodes,
): PlacedEffect<T>[] {
  const all = [...withPaths(original)];
  const now = nodes === original ? all : [...withPaths(nodes)];
  const heights = heightsOf(nodes);
  const placed = effects.map((effect) => {
    const { anchor } = effect.look;
    const tied = anchor ? search(all, anchor)?.node.id : undefined;
    const found = now.find(({ node }) => node.id === tied);
    const slot = found ? slotNextTo(found, anchor!.side) : { index: nodes.length };
    return { effect, slot, isLost: anchor !== null && !found, isFree: !found };
  });
  const heightOf = ({ slot }: { slot: Slot }) => heights.get(keyOf(slot))!;
  return placed
    .sort(
      (a, b) =>
        heightOf(a) - heightOf(b) ||
        // What is tied to the front layer lies below what is on top of everything.
        Number(a.isFree) - Number(b.isFree) ||
        a.effect.look.order - b.effect.look.order ||
        (a.effect.id < b.effect.id ? -1 : 1),
    )
    .map(({ effect, slot, isLost }) => ({ effect, slot, isLost }));
}

export const keyOf = ({ parentId, index }: Slot): string => `${parentId ?? ''}/${index}`;

/** Numbers all places between the layers from back to front, by the key of the place. */
export function heightsOf(nodes: readonly PsdNode[]): Map<string, number> {
  const heights = new Map<string, number>();
  const visit = (siblings: readonly PsdNode[], parentId?: number) => {
    siblings.forEach((node, index) => {
      heights.set(keyOf({ parentId, index }), heights.size);
      if (node.children) visit(node.children, node.id);
    });
    heights.set(keyOf({ parentId, index: siblings.length }), heights.size);
  };
  visit(nodes);
  return heights;
}

/** Whether something at this place covers a layer, instead of lying below it. */
export function isSlotAbove(nodes: readonly PsdNode[], slot: Slot, id: number): boolean {
  const found = [...withPaths(nodes)].find(({ node }) => node.id === id);
  if (!found) return true;
  const heights = heightsOf(nodes);
  const below = slotIn(found.parent, found.siblings.indexOf(found.node));
  return heights.get(keyOf(slot))! > heights.get(keyOf(below))!;
}

/** The names of the next layer below a place, from the outermost group. Null below everything. */
export function layerBelow(nodes: readonly PsdNode[], { parentId, index }: Slot): string[] | null {
  const all = [...withPaths(nodes)];
  let parent = all.find(({ node }) => node.id === parentId);
  let below = (parent?.node.children ?? nodes)[index - 1];
  // Below the first layer of a group comes what is below the group.
  while (!below && parent) {
    below = parent.siblings[parent.siblings.indexOf(parent.node) - 1];
    parent = parent.parent;
  }
  return all.find(({ node }) => node === below)?.path ?? null;
}
