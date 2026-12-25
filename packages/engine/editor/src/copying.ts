import {
  defaultNodeProperties,
  isInsideInstance,
  parseOverrideKey,
  overrideKey,
  type DocumentStore,
  type NodeProperties,
  type NodeType,
} from '@design-studio/document';
import { newId } from '@design-studio/geometry';
import type { SceneGraph } from '@design-studio/scene';
import type { Cargo } from './containers.js';
import type { Patch } from './placement.js';

export type CopiedNode = {
  type: NodeType;
  /** What is left out is as it is by default. */
  properties: Partial<NodeProperties> & Pick<NodeProperties, 'bounds' | 'transform'>;
  children: CopiedNode[];
  /** The layer that was copied. */
  id?: string;
  /** For the copy of a component, which is an instance: the component itself, for another file. */
  main?: CopiedNode;
  /** For an instance: the same as plain layers, for a file that does not have its component. */
  plain?: CopiedNode;
  /** The components that an instance shows. */
  uses?: string[];
};

const DEFAULTS = new Map(
  Object.entries(defaultNodeProperties()).map(([key, value]) => [key, JSON.stringify(value)]),
);
/** These only mean something to a component and its instances. */
const LINKS: readonly (keyof NodeProperties)[] = [
  'componentRef',
  'componentKey',
  'componentProperties',
  'variantProperties',
  'propertyReferences',
  'overrides',
  'removedFrom',
];

function copyProperties(
  properties: NodeProperties,
  leftOut: readonly (keyof NodeProperties)[] = [],
): CopiedNode['properties'] {
  const { bounds, transform } = properties;
  const changed = Object.entries(properties).filter(
    ([key, value]) =>
      value !== undefined &&
      !leftOut.includes(key as keyof NodeProperties) &&
      DEFAULTS.get(key) !== JSON.stringify(value),
  );
  return structuredClone({ ...Object.fromEntries(changed), bounds, transform });
}

/** A layer as it looks, without any connection to a component. */
export function plainCopy(scene: SceneGraph, id: string): CopiedNode {
  const { type, properties, children } = scene.getNode(id)!;
  const isPlain = type !== 'INSTANCE' && type !== 'COMPONENT' && type !== 'COMPONENT_SET';
  return {
    type: isPlain ? type : 'FRAME',
    properties: copyProperties(properties, LINKS),
    children: children.map((child) => plainCopy(scene, child)),
  };
}

type CopyOptions = {
  /** Adds what another file needs, which does not have the same components. */
  isPortable: boolean;
  /** Layers of a component go on following its properties. */
  isInComponent?: boolean;
};

/** A copy of a layer and everything inside it. The copy of a component is an instance of it. */
export function copyLayer(scene: SceneGraph, id: string, options: CopyOptions): CopiedNode {
  if (isInsideInstance(id)) return plainCopy(scene, id);
  const { isPortable, isInComponent } = options;
  const { type, properties, children, component, name } = scene.getNode(id)!;
  const links = isInComponent ? LINKS.filter((key) => key !== 'propertyReferences') : LINKS;
  if (type === 'COMPONENT') {
    const { bounds, transform, exportSettings, constraints } = properties;
    const { title } = scene.components.info(id)!;
    const own = { bounds, transform, exportSettings, constraints, name: title, componentRef: id };
    return {
      id,
      type: 'INSTANCE',
      properties: structuredClone(own),
      children: [],
      ...(isPortable ? { main: copyComponent(scene, id, options) } : {}),
    };
  }
  if (component !== undefined) {
    const stored = scene.storedInstance(id)!.properties;
    const kept = links.filter((key) => key !== 'componentRef' && key !== 'overrides');
    return {
      id,
      type,
      properties: { ...copyProperties(stored, kept), name },
      children: [],
      uses: [...scene.componentsIn(id)],
      ...(isPortable ? { plain: plainCopy(scene, id) } : {}),
    };
  }
  const isSet = type === 'COMPONENT_SET';
  return {
    id,
    type,
    properties: copyProperties(properties, isSet ? ['removedFrom'] : links),
    children: children.map((child) =>
      isSet ? copyComponent(scene, child, options) : copyLayer(scene, child, options),
    ),
  };
}

/** A component that stays a component. */
export function copyComponent(scene: SceneGraph, id: string, options: CopyOptions): CopiedNode {
  const { type, properties, children } = scene.getNode(id)!;
  return {
    id,
    type,
    properties: copyProperties(properties, ['removedFrom']),
    children: children.map((child) => copyLayer(scene, child, { ...options, isInComponent: true })),
  };
}

/** Puts copies into a document and connects them with each other the way the originals were. */
export class CopyInserter {
  /** What decides about where the copies can go. */
  readonly cargo: Cargo;
  /** How many instances had to become plain layers. */
  plainCount = 0;
  /** The new layer for each one that was copied. */
  private readonly copies = new Map<string, string>();
  private readonly instances: string[] = [];
  /** The components that come along with the copies. */
  private readonly arriving = new Set<string>();

  constructor(
    private readonly store: DocumentStore,
    nodes: readonly CopiedNode[],
  ) {
    const uses = new Set<string>();
    let hasComponent = false;
    const visit = (node: CopiedNode) => {
      const { id, type, children } = this.sourceOf(node);
      hasComponent ||= type === 'COMPONENT' || type === 'COMPONENT_SET' || this.isRemoved(id);
      if (type === 'COMPONENT' && id) this.arriving.add(id);
      if (type === 'INSTANCE') for (const used of node.uses ?? [id!]) uses.add(used);
      children.forEach(visit);
    };
    nodes.forEach(visit);
    this.cargo = { hasComponent, isVariants: false, uses };
  }

  insert(node: CopiedNode, parentId: string | null, change: Patch = {}): string {
    if (this.isRemoved(node.id)) return this.bringBack(node, parentId, change);
    let source = this.sourceOf(node);
    if (source.plain && !source.uses?.every((id) => this.isKnown(id))) {
      source = source.plain;
      this.plainCount += 1;
    }
    const properties = { ...structuredClone(source.properties), ...change };
    if (source.type === 'COMPONENT') properties.componentKey = newId();
    const id = this.store.createNode(source.type, parentId ?? undefined, properties);
    if (source.id) this.copies.set(source.id, id);
    if (source.type === 'INSTANCE') this.instances.push(id);
    for (const child of source.children) this.insert(child, id);
    return id;
  }

  /** Call it when everything is in place. */
  connect(): void {
    const renew = (id: string) => this.copies.get(id) ?? id;
    for (const id of this.instances) {
      const { componentRef, overrides } = this.store.readNode(id)!.properties;
      if (!componentRef || !this.arriving.has(componentRef)) continue;
      this.store.setProperty(id, 'componentRef', renew(componentRef));
      for (const [key, value] of Object.entries(overrides)) {
        const target = parseOverrideKey(key);
        if (!target) continue;
        this.store.setEntry(id, 'overrides', key, undefined);
        const path = target.path.split('/').map(renew).join('/');
        const next = typeof value === 'string' ? renew(value) : value;
        this.store.setEntry(id, 'overrides', overrideKey({ ...target, path }), next);
      }
    }
  }

  /** A component that is not known here comes along itself. Otherwise its copy is an instance. */
  private sourceOf(node: CopiedNode): CopiedNode {
    return node.main && this.store.typeOf(node.id!) !== 'COMPONENT' ? node.main : node;
  }

  private isKnown(component: string): boolean {
    return this.arriving.has(component) || this.store.typeOf(component) !== undefined;
  }

  /** Whether it is a component that was cut out before. */
  private isRemoved(id: string | undefined): boolean {
    if (id === undefined || this.store.parentOf(id) !== null) return false;
    return !this.store.isDeleted(id) && this.store.getProperty(id, 'removedFrom') !== undefined;
  }

  private bringBack(node: CopiedNode, parentId: string | null, change: Patch): string {
    const id = node.id!;
    const { bounds, transform } = { ...node.properties, ...change };
    this.store.moveNode(id, parentId ?? undefined);
    this.store.clearProperty(id, 'removedFrom');
    this.store.setProperty(id, 'bounds', bounds);
    this.store.setProperty(id, 'transform', transform);
    return id;
  }
}
