import type { ChangeEvent, DocumentStore, NodeProperties, NodeType } from '@design-studio/document';
import type { TextShaper } from '@design-studio/renderer-api';
import { LayerOverrides, readOverrides } from './instance-overrides.js';
import { fitted } from './render-node.js';

/** A layer as it is stored, wherever in the document and also after it was deleted. */
export type Master = {
  id: string;
  type: NodeType;
  properties: NodeProperties;
  /** Back to front. */
  children: readonly string[];
  /** For an instance inside of a component: what it changes itself. */
  overrides: LayerOverrides;
};
export type ComponentInfo = {
  id: string;
  root: Master;
  layers: ReadonlyMap<string, Master>;
  parents: ReadonlyMap<string, string>;
  /** The name that instances go by, which is that of the set for one of its variants. */
  title: string;
  setId?: string;
  /** The layers that follow a component property. */
  bound: ReadonlyMap<string, readonly string[]>;
  /** The components that instances in this one show or could show. */
  uses: ReadonlySet<string>;
};

const NODE_ID = /^\d+@\d+$/;
/** Instances have these for themselves, so changing them in the component changes no instance. */
const PRIVATE = new Set<string>([
  'transform',
  'visible',
  'locked',
  'constraints',
  'lockAspectRatio',
  'exportSettings',
  'componentKey',
  'componentProperties',
  'variantProperties',
  'removedFrom',
  'reactions',
  'annotations',
]);

/**
 * Knows every component of the document, on whichever page it is, and finds out which of them
 * look different after a change.
 */
export class ComponentLibrary {
  private readonly masters = new Map<string, Master | undefined>();
  private readonly infos = new Map<string, ComponentInfo | undefined>();
  /** The components that have to be read again when a layer changes. */
  private readonly members = new Map<string, Set<string>>();
  private readonly closures = new Map<string, ReadonlySet<string>>();
  private readonly signatures = new WeakMap<ComponentInfo, Signatures>();
  private readonly changedLayers = new Set<string>();
  private readonly changedTrees = new Set<string>();
  private known?: Set<string>;
  private changedAll = true;
  private shaper?: TextShaper;
  private readonly unsubscribe: () => void;

  constructor(private readonly store: DocumentStore) {
    this.unsubscribe = store.onChange((event) => this.note(event));
  }

  dispose(): void {
    this.unsubscribe();
  }

  setTextShaper(shaper: TextShaper | undefined): void {
    this.shaper = shaper;
    this.changedAll = true;
  }

  get stale(): boolean {
    return this.changedAll || this.changedLayers.size + this.changedTrees.size > 0;
  }

  /** The components that look different since the last time, or `all` of them. */
  refresh(): ReadonlySet<string> | 'all' {
    if (this.changedAll) {
      this.changedAll = false;
      this.forgetChanges();
      for (const cache of [this.masters, this.infos, this.members, this.closures]) cache.clear();
      return 'all';
    }
    const changed = new Set<string>();
    const read: string[] = [];
    for (const id of this.changedTrees) {
      this.masters.delete(id);
      if (this.infos.has(id)) changed.add(id);
      for (const component of this.members.get(id) ?? []) changed.add(component);
    }
    for (const id of this.changedLayers) {
      const components = this.members.get(id);
      const before = this.masters.get(id);
      this.masters.delete(id);
      if (!components) continue;
      const after = this.master(id);
      const isPart = !before || !after || this.looksDifferent(before, after);
      for (const component of components) {
        // What only the component itself shows is no reason to make its instances again.
        if (id === component || before?.type === 'COMPONENT_SET') {
          if (isPart) changed.add(component);
          else read.push(component);
        } else changed.add(component);
      }
    }
    this.forgetChanges();
    for (const id of read) {
      this.infos.delete(id);
      this.info(id);
    }
    if (changed.size === 0) return changed;
    this.closures.clear();
    for (const id of changed) this.infos.delete(id);
    for (const id of [...this.infos.keys()]) if (this.isUsing(id, changed)) changed.add(id);
    return changed;
  }

  /** Nothing when there never was such a layer. */
  info(id: string): ComponentInfo | undefined {
    if (this.infos.has(id)) return this.infos.get(id);
    const info = this.load(id);
    this.infos.set(id, info);
    this.join(id, id);
    return info;
  }

  /** Whether showing the first component means showing the second one inside of it. */
  reaches(from: string, to: string): boolean {
    return from === to || this.closureOf(from).has(to);
  }

  master(id: string): Master | undefined {
    if (this.masters.has(id)) return this.masters.get(id);
    const node = this.store.readNode(id);
    const master: Master | undefined = node && {
      id,
      type: node.type,
      properties: fitted(node.type, node.properties, this.shaper),
      children: this.store.getChildren(id),
      overrides: readOverrides(node.properties.overrides),
    };
    this.masters.set(id, master);
    return master;
  }

  /** The component that a layer is part of, or is itself. */
  componentOf(id: string): string | undefined {
    for (let current: string | null = id; current; current = this.store.parentOf(current)) {
      const type = this.store.typeOf(current);
      if (type === 'COMPONENT') return current;
      if (type === undefined || type === 'PAGE') return undefined;
    }
    return undefined;
  }

  /**
   * The layer that plays the same part in another component, so that an instance keeps what it
   * changed when it shows another component. Names decide, and where they stand.
   */
  counterpart(layerId: string, target: ComponentInfo): { id?: string; owner?: string } {
    const owner = this.componentOf(layerId);
    const source = owner === undefined ? undefined : this.info(owner);
    if (!source || source.id === target.id) return {};
    const signature = this.signaturesOf(source).of.get(layerId);
    if (!signature) return { owner };
    const { byPlace, byName } = this.signaturesOf(target);
    return { owner, id: byPlace.get(signature.place) ?? byName.get(signature.name) ?? undefined };
  }

  /** Every component and set that is on a page, in no particular order. */
  ids(): string[] {
    if (!this.known) {
      this.known = new Set();
      for (const id of this.store.getNodeIds()) this.remember(id);
    }
    return [...this.known].filter((id) => !this.isRemoved(id));
  }

  /** Whether a component is on no page any more, so that it only lives on in its instances. */
  isRemoved(id: string): boolean {
    if (this.store.typeOf(id) === undefined || this.store.isDeleted(id)) return true;
    for (let current: string | null = id; current; ) {
      const parent: string | null = this.store.parentOf(current);
      if (parent === null) return this.store.getProperty(current, 'removedFrom') !== undefined;
      current = parent;
    }
    return true;
  }

  private note({ key, nodeId, parents = [] }: ChangeEvent): void {
    if (key === 'reset') {
      this.changedAll = true;
      this.known = undefined;
    } else if (key === '__tree') {
      this.changedTrees.add(nodeId);
      for (const parent of parents) if (parent !== null) this.changedTrees.add(parent);
    } else if (nodeId !== '*') {
      this.changedLayers.add(nodeId);
      if (key === 'type' && this.known) this.remember(nodeId);
    }
  }

  private remember(id: string): void {
    const type = this.store.typeOf(id);
    if (type === 'COMPONENT' || type === 'COMPONENT_SET') this.known!.add(id);
    else this.known!.delete(id);
  }

  private forgetChanges(): void {
    this.changedLayers.clear();
    this.changedTrees.clear();
  }

  private join(layerId: string, component: string): void {
    const components = this.members.get(layerId);
    if (components) components.add(component);
    else this.members.set(layerId, new Set([component]));
  }

  private load(id: string): ComponentInfo | undefined {
    const root = this.master(id);
    if (!root) return undefined;
    const layers = new Map<string, Master>();
    const parents = new Map<string, string>();
    const bound = new Map<string, string[]>();
    const uses = new Set<string>();
    const visit = (layer: Master) => {
      layers.set(layer.id, layer);
      this.join(layer.id, id);
      const { componentRef, propertyReferences = {}, overrides } = layer.properties;
      for (const property of Object.values(propertyReferences))
        if (property) bound.set(property, [...(bound.get(property) ?? []), layer.id]);
      if (layer.type === 'INSTANCE' && componentRef) {
        uses.add(componentRef);
        for (const [key, value] of Object.entries(overrides))
          if (typeof value === 'string' && NODE_ID.test(value) && !/:(name|characters)$/.test(key))
            uses.add(value);
        return;
      }
      for (const child of layer.children) {
        const inside = this.master(child);
        if (!inside || layers.has(child)) continue;
        parents.set(child, layer.id);
        visit(inside);
      }
    };
    visit(root);
    // A variant that was deleted still belongs to its set, so that instances can choose another one.
    const parent = this.store.parentOf(id) ?? root.properties.removedFrom;
    const set = parent && this.store.typeOf(parent) === 'COMPONENT_SET' ? this.master(parent) : undefined;
    if (set) this.join(set.id, id);
    return {
      id,
      root,
      layers,
      parents,
      title: (set ?? root).properties.name,
      ...(set ? { setId: set.id } : {}),
      bound,
      uses,
    };
  }

  private looksDifferent(before: Master, after: Master): boolean {
    if (before.type !== after.type) return true;
    if (after.type === 'COMPONENT_SET') return before.properties.name !== after.properties.name;
    const { bounds: old } = before.properties;
    const { bounds } = after.properties;
    if (old.width !== bounds.width || old.height !== bounds.height) return true;
    return (Object.keys(after.properties) as (keyof NodeProperties)[]).some(
      (key) =>
        key !== 'bounds' &&
        !PRIVATE.has(key) &&
        JSON.stringify(before.properties[key]) !== JSON.stringify(after.properties[key]),
    );
  }

  private isUsing(id: string, changed: ReadonlySet<string>): boolean {
    for (const used of this.closureOf(id)) if (changed.has(used)) return true;
    return false;
  }

  /** Every component that shows up somewhere inside of this one. */
  private closureOf(id: string): ReadonlySet<string> {
    const known = this.closures.get(id);
    if (known) return known;
    const result = new Set<string>();
    const open = [id];
    for (let next = open.pop(); next !== undefined; next = open.pop())
      for (const used of this.info(next)?.uses ?? [])
        if (!result.has(used)) {
          result.add(used);
          open.push(used);
        }
    this.closures.set(id, result);
    return result;
  }

  private signaturesOf(info: ComponentInfo): Signatures {
    const known = this.signatures.get(info);
    if (known) return known;
    const result: Signatures = { of: new Map(), byPlace: new Map(), byName: new Map() };
    const visit = (id: string, path: string) => {
      const layer = info.layers.get(id)!;
      if (id !== info.id) {
        const name = `${layer.type}\n${layer.properties.name}`;
        const base = `${path}\n${name}`;
        let place = base;
        for (let count = 1; result.byPlace.has(place); count += 1) place = `${base}\n${count}`;
        result.of.set(id, { place, name });
        result.byPlace.set(place, id);
        // Two layers with one name are no help in finding the right one.
        result.byName.set(name, result.byName.has(name) ? null : id);
        path = `${path}\n${layer.properties.name}`;
      }
      for (const child of layer.children) if (info.parents.get(child) === id) visit(child, path);
    };
    visit(info.id, '');
    this.signatures.set(info, result);
    return result;
  }
}

type Signatures = {
  of: Map<string, { place: string; name: string }>;
  byPlace: Map<string, string>;
  byName: Map<string, string | null>;
};
