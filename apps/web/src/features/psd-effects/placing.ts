import {
  anchorTo,
  heightsOf,
  keyOf,
  slotBeside,
  type Anchor,
  type EffectLook,
  type PlacedEffect,
} from '@design-studio/effects';
import { findNode, type PsdNode } from '@design-studio/psd-io';
import type { DropMark } from '../psd-viewer/tree-drop.js';
import { isLayerRow, type ListRow } from '../psd-viewer/tree-rows.js';

/** Where an effect goes: the layer that it stays with, and its order among others there. */
export type EffectPlace = Pick<EffectLook, 'anchor' | 'order'>;
/** The effect or the layer whose row shows where a dragged effect would go. */
export type EffectDrop = { place: EffectPlace; row: string | number; mark: DropMark };
export type Surroundings = {
  /** The layers as they are arranged now, and as they are in the file. */
  nodes: readonly PsdNode[];
  original: readonly PsdNode[];
  /** All effects from back to front. */
  placed: readonly PlacedEffect[];
  /** The effect that gets another place. */
  id: string;
};

const isFree = ({ effect, isLost }: PlacedEffect) => effect.look.anchor === null || isLost;
const orderOf = ({ effect }: PlacedEffect) => effect.look.order;
const others = ({ placed, id }: Surroundings) => placed.filter(({ effect }) => effect.id !== id);

/** Directly above or below a layer. No other effect comes between them. */
export function beside(
  around: Surroundings,
  layerId: number,
  side: Anchor['side'],
): EffectPlace | undefined {
  const anchor = anchorTo(around.original, layerId, side);
  const slot = slotBeside(around.nodes, layerId, side);
  if (!anchor || !slot) return undefined;
  const orders = others(around)
    .filter((one) => !isFree(one) && keyOf(one.slot) === keyOf(slot))
    .map(orderOf);
  if (orders.length === 0) return { anchor, order: 0 };
  return { anchor, order: side === 'above' ? Math.min(...orders) - 1 : Math.max(...orders) + 1 };
}

/** On top of everything. */
export function inFront(around: Surroundings): EffectPlace {
  const orders = others(around).filter(isFree).map(orderOf);
  return { anchor: null, order: orders.length > 0 ? Math.max(...orders) + 1 : 0 };
}

/** Below everything. */
export function atBack(around: Surroundings): EffectPlace | undefined {
  const [back] = around.nodes;
  const place = back && beside(around, back.id, 'below');
  if (!place) return undefined;
  const orders = others(around)
    .filter(({ slot }) => keyOf(slot) === keyOf({ index: 0 }))
    .map(orderOf);
  return { ...place, order: orders.length > 0 ? Math.min(...orders) - 1 : 0 };
}

/** Next to another effect, at the same place between the layers. */
function besideEffect(around: Surroundings, other: PlacedEffect, isBefore: boolean): EffectPlace {
  const same = others(around).filter(
    (one) => keyOf(one.slot) === keyOf(other.slot) && isFree(one) === isFree(other),
  );
  const at = same.findIndex(({ effect }) => effect.id === other.effect.id);
  const next = same[at + (isBefore ? 1 : -1)];
  const order = orderOf(other);
  return {
    anchor: isFree(other) ? null : other.effect.look.anchor,
    order: next ? (order + orderOf(next)) / 2 : order + (isBefore ? 1 : -1),
  };
}

/**
 * Where a dragged effect goes. `position` is where the pointer is in the list, counted in rows.
 * It works like dragging layers: the middle of a group means inside it.
 */
export function effectDropAt(
  around: Surroundings,
  rows: readonly ListRow[],
  position: number,
): EffectDrop | undefined {
  const at = Math.max(0, Math.floor(position));
  const row = rows[at];
  if (!row) {
    const last = rows.at(-1);
    const place = atBack(around);
    if (!last || !place) return undefined;
    const key = isLayerRow(last) ? last.node.id : last.placed.effect.id;
    return { place, row: key, mark: 'after' };
  }
  const ratio = position - at;
  const isBefore = ratio < 0.5;
  if (!isLayerRow(row)) {
    const { effect } = row.placed;
    if (effect.id === around.id) return undefined;
    const place = besideEffect(around, row.placed, isBefore);
    return { place, row: effect.id, mark: isBefore ? 'before' : 'after' };
  }
  const { id, children } = row.node;
  const isInside = children !== undefined && ratio > 0.25 && ratio < 0.75;
  if (children && (isInside || (row.isExpanded && ratio >= 0.75))) {
    const front = children.at(-1);
    const place = front && inFrontOf(around, front.id);
    return place && { place, row: id, mark: 'inside' };
  }
  // Nothing can be put between a layer and those that are clipped to it.
  const siblings = findNode(around.nodes, id)!.parents.at(-1)?.children ?? around.nodes;
  let index = siblings.findIndex((node) => node.id === id);
  if (isBefore) while (siblings[index + 1]?.clipped) index += 1;
  else while (index > 0 && siblings[index]!.clipped) index -= 1;
  const layerId = siblings[index]!.id;
  const place = beside(around, layerId, isBefore ? 'above' : 'below');
  return place && { place, row: layerId, mark: isBefore ? 'before' : 'after' };
}

/** Above a layer and above all effects that are there already. */
function inFrontOf(around: Surroundings, layerId: number): EffectPlace | undefined {
  const place = beside(around, layerId, 'above');
  const slot = slotBeside(around.nodes, layerId, 'above');
  if (!place || !slot) return undefined;
  const orders = others(around)
    .filter((one) => !isFree(one) && keyOf(one.slot) === keyOf(slot))
    .map(orderOf);
  return { ...place, order: orders.length > 0 ? Math.max(...orders) + 1 : 0 };
}

/** A layer with those that are clipped to it. They are passed in one step. */
export type Unit = { base: PsdNode; parents: readonly PsdNode[] };

/**
 * What an effect passes on its way to the back or to the front, the nearest one first. Groups are
 * not passed as a whole, because an effect can lie between their layers.
 */
export function unitsBeyond(
  { nodes, placed, id }: Surroundings,
  side: Anchor['side'],
  isVisible: (node: PsdNode) => boolean,
): Unit[] {
  const mine = placed.find(({ effect }) => effect.id === id);
  if (!mine) return [];
  const heights = heightsOf(nodes);
  const now = heights.get(keyOf(mine.slot))!;
  const units = unitsIn(nodes, isVisible).filter(({ base }) => {
    // Going down, everything counts whose upper side is not above the effect.
    const near = slotBeside(nodes, base.id, side === 'below' ? 'above' : 'below')!;
    const height = heights.get(keyOf(near))!;
    return side === 'below' ? height <= now : height >= now;
  });
  return side === 'below' ? units.reverse() : units;
}

/** Everything that is switched on, from back to front. */
export function unitsIn(
  nodes: readonly PsdNode[],
  isVisible: (node: PsdNode) => boolean,
  parents: readonly PsdNode[] = [],
): Unit[] {
  return nodes.flatMap((node, index): Unit[] => {
    if (node.clipped || !isVisible(node)) return [];
    const isStack = nodes[index + 1]?.clipped;
    if (node.children && !isStack) return unitsIn(node.children, isVisible, [...parents, node]);
    return [{ base: node, parents }];
  });
}
