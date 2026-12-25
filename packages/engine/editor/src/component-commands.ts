import {
  isInsideInstance,
  joinId,
  overrideKey,
  splitId,
  type DocumentStore,
  type NodeProperties,
  type NodeType,
} from '@design-studio/document';
import {
  multiplyMatrix,
  newId,
  translateMatrix,
  type Matrix,
  type Point,
} from '@design-studio/geometry';
import {
  definitionsOf,
  INSTANCE_KEYS,
  ownerOf,
  placementFor,
  type InstanceLayer,
  type SceneGraph,
  type SceneNode,
} from '@design-studio/scene';
import { canHold, cargoOf, type Cargo } from './containers.js';
import { pathAround } from './instance-writing.js';
import type { Patch } from './placement.js';
import { topmost } from './selection.js';

/** What these commands need from the ones that change layers in general. */
export type CommandKit = {
  store: DocumentStore;
  scene: SceneGraph;
  /** Everything in it is one undo step. It can consist of several commands. */
  asOneStep(work: () => void): void;
  run(origin: string, work: () => void): void;
  node(id: string): SceneNode | undefined;
  write(id: string, patch: Patch): void;
  place(node: SceneNode, world: Matrix, parentId: string | null): void;
  arrange(ids: readonly string[], parentId: string | null, index?: number): void;
  wrap(ids: readonly string[], type: 'COMPONENT' | 'COMPONENT_SET', name?: string): string | undefined;
  ungroup(ids: readonly string[]): void;
  landingAt(point: Point, cargo: Cargo): { parentId: string | null; toParent: Matrix };
  select(ids: readonly string[]): void;
};
/** Why an instance has no component that could be opened, or nothing when all is well. */
export type ComponentState = 'removed' | 'plain' | 'missing' | undefined;

const GAP = 40;
/** From this share of the width on, a centred layer is a background rather than a thing on it. */
const BACKGROUND_SHARE = 0.6;
const NOT_COMPONENTS: ReadonlySet<NodeType> = new Set([
  'PAGE',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
]);
const UNTURNED = { matrix: [1, 0, 0, 1, 0, 0], rotation: 0, x: 0, y: 0 } as const;

/** Everything that is done with components and their instances as such. */
export class ComponentCommands {
  constructor(private readonly kit: CommandKit) {}

  // ---- Making components

  canCreate(ids: readonly string[]): boolean {
    const nodes = ids.map((id) => this.kit.node(id));
    return (
      nodes.length > 0 &&
      nodes.every((node) => node && !isInsideInstance(node.id) && !NOT_COMPONENTS.has(node.type))
    );
  }

  /** Makes one component of all the layers. */
  create(ids: readonly string[]): string | undefined {
    if (!this.canCreate(ids)) return undefined;
    let made: string | undefined;
    this.kit.asOneStep(() => {
      made = this.make(topmost(this.kit.scene, ids));
    });
    if (made) this.kit.select([made]);
    return made;
  }

  /** Makes a component of each layer. */
  createEach(ids: readonly string[]): string[] {
    if (!this.canCreate(ids)) return [];
    const made: string[] = [];
    this.kit.asOneStep(() => {
      for (const id of topmost(this.kit.scene, ids)) {
        const component = this.make([id]);
        if (component) made.push(component);
      }
    });
    this.kit.select(made);
    return made;
  }

  private make(ids: readonly string[]): string | undefined {
    const { store, scene } = this.kit;
    const only = ids.length === 1 ? this.kit.node(ids[0]!) : undefined;
    let id = only?.type === 'FRAME' ? only.id : undefined;
    if (!id) {
      id = this.kit.wrap(ids, 'COMPONENT', only?.name);
      // A plain group has nothing to add to the component around it.
      if (id && only?.type === 'GROUP' && isPlainGroup(only)) this.kit.ungroup([only.id]);
    }
    if (!id) return undefined;
    const component = id;
    this.kit.run('create-component', () => {
      store.setType(component, 'COMPONENT');
      store.setProperty(component, 'componentKey', newId());
      this.suggestConstraints(component);
    });
    const parent = store.parentOf(component);
    const around = parent === null ? undefined : scene.components.componentOf(parent);
    if (around) this.moveOut(component, around);
    return component;
  }

  /**
   * Layers that nobody gave constraints are held where they obviously belong when an instance gets
   * another size: a background goes along with it, and what is in the middle stays there.
   */
  private suggestConstraints(component: string): void {
    const root = this.kit.node(component)!;
    const along = (start: number, length: number, whole: number) => {
      const isCentred = Math.abs(start * 2 + length - whole) <= 1;
      if (!isCentred) return 'MIN';
      return length >= whole * BACKGROUND_SHARE ? 'STRETCH' : 'CENTER';
    };
    for (const id of root.children) {
      const { type, properties } = this.kit.node(id)!;
      const { bounds, constraints, transform } = properties;
      if (type === 'GROUP' || transform.rotation !== 0) continue;
      if (constraints.horizontal !== 'MIN' || constraints.vertical !== 'MIN') continue;
      const next = {
        horizontal: along(bounds.x, bounds.width, root.box.width),
        vertical: along(bounds.y, bounds.height, root.box.height),
      } as const;
      // Stretching letters makes no sense. A longer line of text grows from its middle.
      const forText = { MIN: 'MIN', CENTER: 'CENTER', STRETCH: 'CENTER' } as const;
      this.kit.write(id, {
        constraints:
          type === 'TEXT'
            ? { horizontal: forText[next.horizontal], vertical: forText[next.vertical] }
            : next,
      });
    }
  }

  /** A component cannot be part of another one, so it goes beside it and leaves an instance. */
  private moveOut(id: string, around: string): void {
    const { store, scene } = this.kit;
    const { setId } = scene.components.info(around)!;
    const outer = this.kit.node(setId ?? around)!;
    const node = this.kit.node(id)!;
    this.kit.run('create-component', () => {
      const index = scene.childrenOf(node.parentId).indexOf(id);
      const { bounds, transform, constraints } = node.properties;
      const instance = this.insert(id, node.parentId, { bounds, transform, constraints });
      this.kit.arrange([instance], node.parentId, index);
      store.moveNode(id, outer.parentId ?? undefined);
      const world = translateMatrix(outer.bounds.x + outer.bounds.width + GAP, node.bounds.y);
      const upright = { ...node, properties: { ...node.properties, transform: UNTURNED as never } };
      this.kit.place(upright, world, outer.parentId);
      store.setProperty(id, 'transform', UNTURNED);
    });
  }

  // ---- Making instances

  /** Adds an instance with its middle at a point of the world. */
  placeAt(component: string, center: Point): string | undefined {
    const info = this.kit.scene.components.info(component);
    if (!info) return undefined;
    let id = '';
    this.kit.run('place-instance', () => {
      const { width, height } = info.root.properties.bounds;
      const cargo = { hasComponent: false, isVariants: false, uses: new Set([component]) };
      const { parentId, toParent } = this.kit.landingAt(center, cargo);
      const world = translateMatrix(
        Math.round(center.x - width / 2),
        Math.round(center.y - height / 2),
      );
      const upright = { bounds: { x: 0, y: 0, width, height }, transform: UNTURNED as never };
      id = this.insert(component, parentId, placementFor(multiplyMatrix(toParent, world), upright));
    });
    this.kit.select([id]);
    return id;
  }

  private insert(component: string, parentId: string | null, properties: Patch): string {
    const { title } = this.kit.scene.components.info(component)!;
    return this.kit.store.createNode('INSTANCE', parentId ?? undefined, {
      ...properties,
      name: title,
      componentRef: component,
    });
  }

  // ---- Changing instances

  /** Whether the layers can show this component without showing themselves. */
  canSwap(ids: readonly string[], component: string): boolean {
    const { scene } = this.kit;
    return ids.every((id) => {
      const { instanceId, path } = splitId(id);
      const container = path
        ? scene.layerOf(joinId(instanceId, pathAround(path)))?.component
        : scene.storedInstance(instanceId)?.within;
      return container === undefined || !scene.components.reaches(component, container);
    });
  }

  /** Lets instances show another component. What they change goes over to it where it fits. */
  swap(ids: readonly string[], component: string): void {
    this.kit.run('swap-instance', () => {
      for (const id of ids) {
        const node = this.kit.node(id);
        if (!node?.component || node.component === component || !this.canSwap([id], component)) continue;
        this.keepValues(id, node.component, component);
        this.kit.write(id, { componentRef: component });
      }
    });
  }

  /** Properties of another component are other ones, but those with the same name mean the same. */
  private keepValues(id: string, from: string, to: string): void {
    const { store, scene } = this.kit;
    const [before, after] = [from, to].map((each) => scene.components.info(each));
    if (!before || !after || ownerOf(before) === ownerOf(after)) return;
    const known = definitionsOf(scene.components, ownerOf(before));
    const next = definitionsOf(scene.components, ownerOf(after));
    const { instanceId, path } = splitId(id);
    const { overrides } = scene.storedInstance(instanceId)!.properties;
    for (const { id: property, type, name } of known) {
      const same = next.find((each) => each.type === type && each.name === name);
      const value = overrides[overrideKey({ path, kind: 'component', name: property })];
      if (same && value !== undefined)
        store.setEntry(instanceId, 'overrides', overrideKey({ path, kind: 'component', name: same.id }), value);
    }
  }

  /**
   * Takes back what instances change, so that they look like their component again. With a name it
   * is only about that property of the layers themselves.
   */
  reset(ids: readonly string[], name?: string): void {
    this.kit.run('reset-instance', () => {
      for (const id of ids) {
        const keys = this.changesFor(id, name).map(({ key }) => key);
        this.resetChanges(id, keys);
      }
    });
  }

  /** Takes back some of what the instance around a layer changes. */
  resetChanges(id: string, keys: readonly string[]): void {
    const { instanceId } = splitId(id);
    this.kit.run('reset-instance', () => {
      for (const key of keys) this.kit.store.setEntry(instanceId, 'overrides', key, undefined);
    });
  }

  /** What `reset` would take back. The name of an instance is not part of how it looks. */
  changesFor(id: string, name?: string) {
    const { scene } = this.kit;
    const { instanceId, path } = splitId(id);
    const node = scene.getNode(id);
    const changes = scene.changesOf(instanceId);
    if (name === undefined) {
      if (!path) return changes.filter((change) => change.path !== '' || change.name !== 'name');
      return changes.filter(({ path: at }) => at === path || at?.startsWith(`${path}/`));
    }
    const property = node?.properties.propertyReferences?.[name as 'visible'];
    return changes.filter((change) => {
      if (change.kind === 'component')
        return property === change.name && change.path === pathAround(path);
      if (change.path !== path) return false;
      return (
        change.name === name ||
        change.name.startsWith(`${name}.`) ||
        (name === 'characters' && change.name === 'styledRanges')
      );
    });
  }

  hasChanges(ids: readonly string[]): boolean {
    return ids.some((id) => this.kit.node(id) && this.changesFor(id).length > 0);
  }

  canDetach(ids: readonly string[]): boolean {
    return ids.some((id) => {
      const node = this.kit.node(id);
      return node?.component !== undefined && !node.problem && !isInsideInstance(id);
    });
  }

  /** Turns instances into frames that look exactly the same and follow nothing any more. */
  detach(ids: readonly string[]): void {
    this.kit.run('detach-instance', () => {
      for (const id of ids) if (this.canDetach([id])) this.detachOne(id);
    });
  }

  private detachOne(id: string): void {
    const { store, scene } = this.kit;
    const { properties } = this.kit.node(id)!;
    const stored = scene.storedInstance(id)!.properties;
    const layers = scene.layerOf(id)!.children;
    for (const [key, value] of Object.entries(properties) as [keyof NodeProperties, unknown][])
      if (!COMPONENT_KEYS.has(key) && JSON.stringify(stored[key]) !== JSON.stringify(value))
        store.setProperty(id, key, value);
    for (const key of Object.keys(stored.overrides)) store.setEntry(id, 'overrides', key, undefined);
    store.clearProperty(id, 'componentRef');
    store.setType(id, 'FRAME');
    for (const layer of layers) this.keepLayer(id, layer, id);
  }

  /** Makes a real layer out of one that an instance showed. */
  private keepLayer(instanceId: string, layer: InstanceLayer, parentId: string): void {
    const { store } = this.kit;
    if (layer.component !== undefined) {
      store.createNode('INSTANCE', parentId, this.keptInstance(instanceId, layer));
      return;
    }
    const own = Object.entries(layer.properties).filter(
      ([key]) => !COMPONENT_KEYS.has(key as keyof NodeProperties),
    );
    const id = store.createNode(layer.type, parentId, Object.fromEntries(own));
    for (const child of layer.children) this.keepLayer(instanceId, child, id);
  }

  /** An instance that was inside of another one, with everything that both of them changed. */
  private keptInstance(instanceId: string, layer: InstanceLayer): Patch {
    const { scene } = this.kit;
    const { component, path, properties } = layer;
    const master = scene.components.master(layer.master)!.properties;
    const overrides = { ...master.overrides };
    for (const change of scene.changesOf(instanceId)) {
      if (change.path !== path && !change.path?.startsWith(`${path}/`)) continue;
      if (change.path === path && change.name === 'componentRef') continue;
      const inside = { ...change, path: change.path.slice(path.length + 1) };
      overrides[overrideKey(inside)] = change.value as never;
    }
    const size = scene.components.info(component!)?.root.properties.bounds;
    const { width, height } = properties.bounds;
    if (size && (size.width !== width || size.height !== height))
      overrides[overrideKey({ path: '', kind: 'layer', name: 'size' })] = { width, height };
    const own = INSTANCE_KEYS.filter((key) => !COMPONENT_KEYS.has(key) && properties[key] !== undefined);
    return {
      ...Object.fromEntries(own.map((key) => [key, properties[key]])),
      name: properties.name,
      componentRef: component!,
      overrides,
    };
  }

  // ---- Components that are gone

  stateOf(component: string): ComponentState {
    const { store, scene } = this.kit;
    const type = store.typeOf(component);
    if (type === undefined) return 'missing';
    if (scene.components.isRemoved(component)) return 'removed';
    return type === 'COMPONENT' ? undefined : 'plain';
  }

  /**
   * Deletes layers. Components are only taken off their page, together with where they were, so
   * that their instances go on showing them and they can come back as the same component.
   */
  remove(ids: readonly string[]): void {
    const { store } = this.kit;
    const removed = new Set(ids);
    for (const id of ids) {
      const parent = store.parentOf(id);
      const isVariant = parent !== null && store.typeOf(parent) === 'COMPONENT_SET';
      const isWholeSet = isVariant && store.getChildren(parent).every((child) => removed.has(child));
      if (isWholeSet) this.takeAway(parent);
      else if (!isVariant || store.parentOf(parent) !== null || !store.getProperty(parent, 'removedFrom'))
        this.takeAway(id);
    }
  }

  private takeAway(id: string): void {
    const { store } = this.kit;
    const type = store.typeOf(id);
    if (type === 'COMPONENT' || type === 'COMPONENT_SET') {
      const parent = store.parentOf(id);
      if (parent === null) return store.deleteNode(id);
      store.setProperty(id, 'removedFrom', parent);
      store.moveNode(id, undefined);
      return;
    }
    const visit = (inside: string) => {
      const kind = store.typeOf(inside);
      if (kind === 'COMPONENT' || kind === 'COMPONENT_SET') this.takeAway(inside);
      else for (const child of store.getChildren(inside)) visit(child);
    };
    visit(id);
    store.deleteNode(id);
  }

  /**
   * Brings a component back: to where it was, or else next to one of its instances. Returns its id,
   * which is a new one only when it was deleted for good, for example by an older version.
   */
  restore(component: string, near: string): string | undefined {
    const { store, scene } = this.kit;
    const info = scene.components.info(component);
    const instance = this.kit.node(splitId(near).instanceId);
    if (!info || !instance) return undefined;
    let restored = component;
    this.kit.run('restore-component', () => {
      if (store.typeOf(component) !== 'COMPONENT') store.setType(component, 'COMPONENT');
      if (!scene.components.isRemoved(component)) return;
      const around = store.parentOf(component);
      const isInSet = around !== null && store.typeOf(around) === 'COMPONENT_SET';
      let top = isInSet ? around : component;
      const home = store.getProperty<string>(top, 'removedFrom');
      store.clearProperty(top, 'removedFrom');
      if (home && store.typeOf(home) !== undefined && !scene.components.isRemoved(home))
        return store.moveNode(top, home);
      const parent = store.parentOf(top);
      const isGoneItself = parent !== null && store.typeOf(parent) === undefined;
      const target = scene.pageId ?? undefined;
      if (isGoneItself) {
        const copies = new Map<string, string>();
        top = this.recreate(top, target, copies);
        restored = copies.get(component)!;
        this.repoint(copies);
      } else store.moveNode(top, target);
      const { x, y, width } = instance.bounds;
      const bounds = store.readNode(top)!.properties.bounds;
      store.setProperty(top, 'bounds', { ...bounds, x: Math.round(x + width + GAP * 2), y: Math.round(y) });
    });
    return restored;
  }

  /** Makes the same layers once more, with all that they know about components. */
  recreate(id: string, parentId: string | undefined, copies: Map<string, string>): string {
    const { store } = this.kit;
    const { type, properties } = store.readNode(id)!;
    const known = Object.entries(properties).filter(([, value]) => value !== undefined);
    const copy = store.createNode(type, parentId, Object.fromEntries(known));
    copies.set(id, copy);
    for (const child of store.getChildren(id)) this.recreate(child, copy, copies);
    return copy;
  }

  /** What instances change is found again by the names of the layers. */
  private repoint(copies: ReadonlyMap<string, string>): void {
    const { store } = this.kit;
    for (const id of store.getNodeIds()) {
      if (store.typeOf(id) !== 'INSTANCE') continue;
      const { componentRef, overrides } = store.readNode(id)!.properties;
      const next = componentRef && copies.get(componentRef);
      if (next) store.setProperty(id, 'componentRef', next);
      for (const [key, value] of Object.entries(overrides))
        if (typeof value === 'string' && copies.has(value))
          store.setEntry(id, 'overrides', key, copies.get(value));
    }
  }

  /** Whether layers can be put there without a component ending up in itself. */
  fits(ids: readonly string[], parentId: string | null): boolean {
    return canHold(this.kit.scene, parentId, cargoOf(this.kit.scene, ids));
  }
}

/** Layers that are on their own have no use for these. */
const COMPONENT_KEYS = new Set<keyof NodeProperties>([
  'componentKey',
  'componentRef',
  'componentProperties',
  'variantProperties',
  'propertyReferences',
  'overrides',
  'removedFrom',
]);

function isPlainGroup({ properties }: SceneNode): boolean {
  const { opacity, visible, locked, transform } = properties;
  return opacity === 1 && visible && !locked && transform.rotation === 0 && transform.matrix[0] === 1 && transform.matrix[3] === 1;
}
