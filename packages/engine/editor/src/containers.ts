import { isInsideInstance } from '@design-studio/document';
import type { SceneGraph, SceneNode } from '@design-studio/scene';

/** Layers can be put into these. What is inside of an instance is up to its component. */
export const isOpen = ({ type }: Pick<SceneNode, 'type'>): boolean =>
  type === 'FRAME' || type === 'SECTION' || type === 'COMPONENT';

/** These are looked through when layers are picked, because each layer inside stands for itself. */
export const isLoose = ({ type }: Pick<SceneNode, 'type'>): boolean =>
  type === 'SECTION' || type === 'COMPONENT_SET';

/** What decides about where layers can go. */
export type Cargo = {
  /** Whether one of the layers is a component itself, on its own or further inside. */
  hasComponent: boolean;
  /** Whether all of the layers are components, which a set takes as its variants. */
  isVariants: boolean;
  /** Every component that shows up in the layers. */
  uses: ReadonlySet<string>;
};

export function cargoOf(scene: SceneGraph, ids: readonly string[]): Cargo {
  const uses = new Set<string>();
  let hasComponent = false;
  const visit = (id: string) => {
    const node = scene.getNode(id);
    if (!node) return;
    hasComponent ||= node.type === 'COMPONENT' || node.type === 'COMPONENT_SET';
    if (node.component) for (const used of scene.componentsIn(id)) uses.add(used);
    else node.children.forEach(visit);
  };
  ids.forEach(visit);
  const isVariants = ids.length > 0 && ids.every((id) => scene.getNode(id)?.type === 'COMPONENT');
  return { hasComponent, isVariants, uses };
}

/**
 * Whether layers can be put into a container. A component neither contains another one nor shows
 * itself, whatever way round, and an instance only has the layers of its component.
 */
export function canHold(scene: SceneGraph, parentId: string | null, cargo: Cargo): boolean {
  if (parentId === null || parentId === scene.pageId) return true;
  if (isInsideInstance(parentId)) return false;
  const parent = scene.getNode(parentId);
  if (!parent || parent.component) return false;
  if (parent.type === 'COMPONENT_SET') return cargo.isVariants;
  const around = scene.components.componentOf(parentId);
  if (around === undefined) return true;
  if (cargo.hasComponent) return false;
  return ![...cargo.uses].some((used) => scene.components.reaches(used, around));
}
