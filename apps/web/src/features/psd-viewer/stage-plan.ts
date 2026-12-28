import { keyOf } from '@design-studio/effects';
import type { PsdNode } from '@design-studio/psd-io';
import { blendsWithBelow, isTransparentGroup } from '@design-studio/psd-render';

/** One thing after the other, from back to front. */
export type StageStep =
  /** Layers that can be put together once. */
  | { kind: 'layers'; nodes: PsdNode[] }
  /** Layers whose colors depend on something below them that moves. */
  | { kind: 'live'; nodes: PsdNode[] }
  /** The effects at one place. */
  | { kind: 'slot'; key: string }
  /** A group with an effect inside, that has an opacity, a mask or a blend mode of its own. */
  | { kind: 'group'; node: PsdNode; steps: StageStep[] };

/**
 * Cuts the layers where effects lie between them. What is between two effects never changes while
 * they play, so it only has to be put together once. Without effects that is everything.
 *
 * Soft edges of text that lies directly on an effect are mixed in the plain way instead of that of
 * Photoshop, because the other one would need everything below for every single text.
 */
export function planStage(
  nodes: readonly PsdNode[],
  isVisible: (node: PsdNode) => boolean,
  slots: ReadonlySet<string>,
  /** The group that these layers are in. Nothing below it shines through. */
  groupId?: number,
): StageStep[] {
  const steps: StageStep[] = [];
  /** Whether something that moves is below, within the same picture. */
  let isMoving = false;

  const push = (kind: 'layers' | 'live', stack: readonly PsdNode[]) => {
    const last = steps.at(-1);
    if (last?.kind === kind) last.nodes.push(...stack);
    else steps.push({ kind, nodes: [...stack] });
  };
  const pushSlot = (key: string) => {
    if (!slots.has(key)) return;
    steps.push({ kind: 'slot', key });
    isMoving = true;
  };
  const visit = (siblings: readonly PsdNode[], parentId?: number) => {
    for (let index = 0; index < siblings.length; ) {
      pushSlot(keyOf({ parentId, index }));
      let end = index + 1;
      while (siblings[end]?.clipped) end += 1;
      const node = siblings[index]!;
      const stack = siblings.slice(index, end);
      index = end;
      if (!isVisible(node)) continue;
      const inside = slotsWithin(node, slots, isVisible);
      const isAlone = stack.length === 1 && node.children !== undefined;
      if (
        isAlone &&
        isTransparentGroup(node) &&
        (inside.length > 0 || (isMoving && hasBlends(node)))
      )
        visit(node.children!, node.id);
      else if (isAlone && inside.length > 0) {
        const within = planStage(node.children!, isVisible, slots, node.id);
        steps.push({ kind: 'group', node, steps: within });
        isMoving = true;
      } else {
        push(isMoving && blendsWithBelow(node.blend) ? 'live' : 'layers', stack);
        // Other layers are clipped to this group, so nothing can be put between its own.
        inside.forEach(pushSlot);
      }
    }
    pushSlot(keyOf({ parentId, index: siblings.length }));
  };
  visit(nodes, groupId);
  return steps;
}

function hasBlends({ children = [] }: PsdNode): boolean {
  return children.some(
    (child) => blendsWithBelow(child.blend) || (isTransparentGroup(child) && hasBlends(child)),
  );
}

/** The places inside of a group that can be seen, from back to front. */
function slotsWithin(
  { id, children }: PsdNode,
  slots: ReadonlySet<string>,
  isVisible: (node: PsdNode) => boolean,
): string[] {
  if (!children) return [];
  const found: string[] = [];
  const add = (index: number) => {
    const key = keyOf({ parentId: id, index });
    if (slots.has(key)) found.push(key);
  };
  children.forEach((child, index) => {
    add(index);
    if (isVisible(child)) found.push(...slotsWithin(child, slots, isVisible));
  });
  add(children.length);
  return found;
}
