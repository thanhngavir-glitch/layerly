import type { PsdNode, Rect } from './manifest.js';
import { unionRect } from './pixels.js';

export type Offset = { x: number; y: number };
/** `index` counts all children of the parent from the back, also those that are being moved. */
export type Place = { parentId?: number; index: number };

const NOWHERE: Rect = { x: 0, y: 0, width: 0, height: 0 };
const shift = <T extends Rect>(rect: T, { x, y }: Offset): T => ({
  ...rect,
  x: rect.x + x,
  y: rect.y + y,
});

function translate(node: PsdNode, by: Offset): PsdNode {
  const { picture, shape, mask, children } = node;
  return {
    ...node,
    frame: shift(node.frame, by),
    ...(picture && { picture: shift(picture, by) }),
    ...(shape && { shape: shift(shape, by) }),
    ...(mask?.picture && { mask: { ...mask, picture: shift(mask.picture, by) } }),
    ...(children && { children: children.map((child) => translate(child, by)) }),
  };
}

/** The box around everything in a group. Drawing a group on its own is cut to it. */
export function frameAround(children: readonly PsdNode[]): Rect {
  return (
    children.reduce<Rect | undefined>(
      (all, { frame }) => (frame.width && frame.height ? unionRect(all, frame) : all),
      undefined,
    ) ?? NOWHERE
  );
}

const withChildren = (group: PsdNode, children: PsdNode[]): PsdNode => ({
  ...group,
  children,
  frame: frameAround(children),
});

/** Changes some nodes and keeps all others as they are, so that nothing changes when none did. */
function replace(
  nodes: readonly PsdNode[],
  change: (node: PsdNode) => PsdNode | undefined,
): readonly PsdNode[] {
  let isChanged = false;
  const next = nodes.map((node) => {
    let changed = change(node);
    if (!changed) {
      const children = node.children && replace(node.children, change);
      changed = children === node.children ? node : withChildren(node, children as PsdNode[]);
    }
    isChanged ||= changed !== node;
    return changed;
  });
  return isChanged ? next : nodes;
}

/**
 * Moves layers and groups by whole pixels. A group takes its mask along. Layers clipped to one
 * that is moved stay where they are, as in Photoshop.
 */
export function moveNodes(
  nodes: readonly PsdNode[],
  ids: ReadonlySet<number>,
  by: Offset,
): readonly PsdNode[] {
  if (by.x === 0 && by.y === 0) return nodes;
  return replace(nodes, (node) => (ids.has(node.id) ? translate(node, by) : undefined));
}

/** A layer with those clipped to it, which belong together when the order changes. */
type Run = { base: PsdNode; clipped: PsdNode[] };

function runsOf(nodes: readonly PsdNode[]): Run[] {
  const runs: Run[] = [];
  for (const node of nodes) {
    if (node.clipped && runs.length > 0) runs.at(-1)!.clipped.push(node);
    else runs.push({ base: node, clipped: [] });
  }
  return runs;
}

type Taken = Run & {
  /** What a clipped layer that is moved alone was clipped to. */ from?: number;
};

function childrenOf(nodes: readonly PsdNode[], parentId?: number): readonly PsdNode[] | undefined {
  if (parentId === undefined) return nodes;
  for (const { id, children } of nodes) {
    if (!children) continue;
    const found = id === parentId ? children : childrenOf(children, parentId);
    if (found) return found;
  }
  return undefined;
}

/**
 * Moves nodes to another place in the order, or into another group, without moving their pixels.
 * What is clipped stays right: a layer takes along those clipped to it, one that leaves what it
 * was clipped to is not clipped any more, and one that is put between a layer and those clipped
 * to it is clipped as well.
 */
export function placeNodes(
  nodes: readonly PsdNode[],
  ids: ReadonlySet<number>,
  { parentId, index }: Place,
): readonly PsdNode[] {
  const taken: Taken[] = [];
  const takenIds = new Set<number>();
  let isIntoItself = false;
  const take = (siblings: readonly PsdNode[]): readonly PsdNode[] => {
    const left: PsdNode[] = [];
    let isChanged = false;
    for (const { base, clipped } of runsOf(siblings)) {
      const alone = clipped.filter(({ id }) => ids.has(id));
      const all = ids.has(base.id) ? [base, ...clipped] : alone;
      if (ids.has(base.id)) taken.push({ base, clipped });
      else for (const node of alone) taken.push({ base: node, clipped: [], from: base.id });
      for (const node of all) {
        takenIds.add(node.id);
        if (parentId !== undefined && childrenOf([node], parentId)) isIntoItself = true;
      }
      for (const node of [base, ...clipped]) {
        if (all.includes(node)) {
          isChanged = true;
          continue;
        }
        const children = node.children && take(node.children);
        const kept = children === node.children ? node : withChildren(node, children as PsdNode[]);
        isChanged ||= kept !== node;
        left.push(kept);
      }
    }
    return isChanged ? left : siblings;
  };
  const siblings = childrenOf(nodes, parentId);
  const rest = take(nodes);
  if (!siblings || taken.length === 0 || isIntoItself) return nodes;

  const at = siblings.slice(0, index).filter(({ id }) => !takenIds.has(id)).length;
  const insert = (into: readonly PsdNode[]): PsdNode[] => {
    let place = at;
    let isInside = Boolean(into[place]?.clipped) && place > 0;
    // A layer with others clipped to it cannot be clipped itself, so it goes in front of them.
    if (isInside && taken.some(({ clipped }) => clipped.length > 0)) {
      while (into[place]?.clipped) place += 1;
      isInside = false;
    }
    let below = place - 1;
    while (below > 0 && into[below]!.clipped) below -= 1;
    let baseId = into[below]?.id;
    const added = taken.flatMap(({ base, clipped, from }) => {
      const isClipped = baseId !== undefined && (isInside || from === baseId);
      if (!isClipped) baseId = undefined;
      return [base.clipped === isClipped ? base : { ...base, clipped: isClipped }, ...clipped];
    });
    return [...into.slice(0, place), ...added, ...into.slice(place)];
  };
  const result =
    parentId === undefined
      ? insert(rest)
      : replace(rest, (node) =>
          node.id === parentId ? withChildren(node, insert(node.children!)) : undefined,
        );
  return isSameArrangement(nodes, result) ? nodes : result;
}

/**
 * How far everything was moved between two arrangements of the same nodes. Returns nothing when
 * they do not differ by one offset only, which means that they look different.
 */
export function offsetBetween(
  before: readonly PsdNode[],
  after: readonly PsdNode[],
): Offset | undefined {
  let offset: Offset | undefined;
  const matches = (a: Rect, b: Rect): boolean => {
    offset ??= { x: b.x - a.x, y: b.y - a.y };
    return b.x - a.x === offset.x && b.y - a.y === offset.y;
  };
  const compare = (a: readonly PsdNode[], b: readonly PsdNode[]): boolean =>
    a.length === b.length &&
    a.every((node, index) => {
      const other = b[index]!;
      if (node.id !== other.id || node.clipped !== other.clipped) return false;
      if (!node.children) return matches(node.frame, other.frame);
      const [mask, otherMask] = [node.mask?.picture, other.mask?.picture];
      if (mask && otherMask && !matches(mask, otherMask)) return false;
      return compare(node.children, other.children ?? []);
    });
  return compare(before, after) ? (offset ?? { x: 0, y: 0 }) : undefined;
}

export function isSameArrangement(a: readonly PsdNode[], b: readonly PsdNode[]): boolean {
  if (a === b) return true;
  const offset = offsetBetween(a, b);
  return offset?.x === 0 && offset.y === 0;
}

/** The nodes themselves, without those that are in a group which is there as well. */
export function topmost(nodes: readonly PsdNode[], ids: ReadonlySet<number>): PsdNode[] {
  return nodes.flatMap((node) =>
    ids.has(node.id) ? [node] : node.children ? topmost(node.children, ids) : [],
  );
}
