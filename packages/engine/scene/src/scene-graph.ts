import RBush from 'rbush';
import {
  isInsideInstance,
  joinId,
  parseOverrideKey,
  splitId,
  type DocumentStore,
  type NodeProperties,
  type NodeType,
  type OverrideTarget,
} from '@design-studio/document';
import {
  applyMatrix,
  convexIntersectsRect,
  distanceToPolylines,
  flattenPath,
  invertMatrix,
  multiplyMatrix,
  pathBounds,
  placeImage,
  pointInPolylines,
  rectCorners,
  transformRect,
  unionRect,
  unionRects,
  type Matrix,
  type Point,
  type Rect,
} from '@design-studio/geometry';
import {
  expandNode,
  type Paint,
  type PictureAlpha,
  type RenderNode,
  type RenderScope,
  type SceneDiff,
  type TextShaper,
} from '@design-studio/renderer-api';
import { ComponentLibrary, type ComponentInfo } from './component-library.js';
import { variantName } from './component-properties.js';
import {
  InstanceResolver,
  isAny,
  type InstanceContent,
  type InstanceLayer,
  type InstanceProblem,
  type ShownInstance,
  type StoredInstance,
} from './instance-content.js';
import { readOverrides } from './instance-overrides.js';
import { outlineForNode } from './node-shape.js';
import { localTransform } from './node-transform.js';
import {
  deriveNode,
  fitted,
  renderNodeOf,
  ROOT,
  type Derived,
  type Outline,
} from './render-node.js';
import { strokeBounds } from './stroke-bounds.js';

export type SceneNode = {
  id: string;
  type: NodeType;
  name: string;
  parentId: string | null;
  children: readonly string[];
  properties: NodeProperties;
  /** From the node's own coordinates to the world. */
  transform: Matrix;
  absoluteTransform: Matrix;
  /** The node's box in its own coordinates. A group's box always fits its children. */
  box: Rect;
  /** The upright world box around `box`. */
  bounds: Rect;
  /** False when the node or one of its ancestors is hidden. */
  visible: boolean;
  /** True when the node or one of its ancestors is locked. */
  locked: boolean;
  /** For an instance: the component that it shows. */
  component?: string;
  /** Why it cannot show its component. */
  problem?: InstanceProblem;
  /** For a layer inside of an instance: the layer in the document that it is a picture of. */
  master?: string;
};
export type InstanceChange = Omit<OverrideTarget, 'path'> & {
  key: string;
  value: unknown;
  path: string | undefined;
};
export type CutOut = { nodes: RenderNode[]; area: Rect };
export type HitOptions = {
  /** How far, in world units, the pointer may be from a thin outline. */
  tolerance?: number;
  /** Nodes to look through, together with everything inside them. */
  ignore?: ReadonlySet<string>;
  /** Nodes whose pictures count everywhere, together with those of everything inside them. */
  solid?: ReadonlySet<string>;
};

type Source = {
  type: NodeType;
  parentId: string | null;
  children: readonly string[];
  /** What the document says. For an instance, `shown` is how it looks. */
  properties: NodeProperties;
  stored?: StoredInstance;
  shown?: ShownInstance;
};
type Entry = { id: string; minX: number; minY: number; maxX: number; maxY: number };

/** Changing one of these also changes how the children are placed or painted. */
const INHERITED = new Set([
  'bounds',
  'transform',
  'visible',
  'locked',
  'opacity',
  'clipContent',
  'cornerRadius',
  'cornerRadii',
]);

/**
 * Keeps one page of the document resolved into world coordinates. `rebuild` reports what the
 * renderer has to change, and the queries answer from the state of the last `rebuild`.
 */
export class SceneGraph {
  private readonly sources = new Map<string, Source>();
  private readonly derived = new Map<string, Derived>();
  private readonly outlines = new Map<string, Outline>();
  private readonly renderNodes = new Map<string, RenderNode>();
  private readonly index = new RBush<Entry>();
  private readonly entries = new Map<string, Entry>();
  private paintOrder: string[] = [];
  private rank = new Map<string, number>();
  private groupBoxes = new Map<string, Rect>();
  private readonly dirty = new Set<string>();
  private readonly dirtyBranches = new Set<string>();
  private readonly dirtyParents = new Set<string | null>();
  private readonly instances = new Set<string>();
  private readonly resolver: InstanceResolver;
  /** Every component of the document, whichever page is shown. */
  readonly components: ComponentLibrary;
  private reset = true;
  private page: string | null = null;
  private revision = 0;
  private shaper?: TextShaper;
  private readonly unsubscribe: () => void;

  constructor(private readonly store: DocumentStore) {
    this.components = new ComponentLibrary(store);
    this.resolver = new InstanceResolver(this.components);
    this.unsubscribe = store.onChange((event) => {
      if (event.key === 'reset') this.reset = true;
      else if (event.key === '__tree') {
        for (const parent of event.parents ?? []) this.dirtyParents.add(parent);
        this.dirtyBranches.add(event.nodeId);
      } else if (event.nodeId !== '*') {
        this.dirty.add(event.nodeId);
        if (INHERITED.has(event.key)) this.dirtyBranches.add(event.nodeId);
      }
    });
  }

  dispose(): void {
    this.unsubscribe();
    this.components.dispose();
  }

  /** Grows whenever `rebuild` finds a change, so views know when to read again. */
  get version(): number {
    return this.revision;
  }

  /** Whether the document changed since the last `rebuild`. */
  get stale(): boolean {
    return (
      this.reset ||
      this.components.stale ||
      this.dirty.size + this.dirtyBranches.size + this.dirtyParents.size > 0
    );
  }

  get pageId(): string | null {
    return this.page;
  }

  /** From now on texts are as large as this shaper says. Call it again when fonts have arrived. */
  setTextShaper(shaper: TextShaper | undefined): void {
    this.shaper = shaper;
    this.components.setTextShaper(shaper);
    this.resolver.setTextShaper(shaper);
    for (const [id, { type }] of this.sources)
      if (type === 'TEXT') {
        this.dirty.add(id);
        this.dirtyBranches.add(id);
      }
  }

  /** Without a page, everything at the top level of the document is shown. */
  setPage(pageId: string | null): void {
    if (pageId === this.page) return;
    this.page = pageId;
    this.reset = true;
  }

  rebuild(): SceneDiff {
    if (!this.stale) return { upsert: [], remove: [] };
    this.revision += 1;
    this.groupBoxes.clear();
    const restructured = this.reset || this.dirtyParents.size > 0;
    const changed = this.components.refresh();
    this.resolver.forget(changed);
    const branches = this.reset ? this.loadEverything() : this.loadChanges(changed);
    const touched = new Set<string>();
    for (const id of branches) this.derive(id, true, touched);
    for (const id of this.dirty) this.derive(id, false, touched);
    this.dirty.clear();
    this.dirtyBranches.clear();
    this.dirtyParents.clear();
    this.reset = false;
    return this.publish(touched, restructured);
  }

  getNode(id: string): SceneNode | undefined {
    if (isInsideInstance(id)) return this.innerNode(id);
    const source = this.sources.get(id);
    const derived = this.derived.get(id);
    if (!source || !derived) return undefined;
    const box = this.boxOf(id);
    const { properties } = source.shown ?? source;
    const isVariant =
      source.type === 'COMPONENT' &&
      source.parentId !== null &&
      this.sources.get(source.parentId)?.type === 'COMPONENT_SET';
    return {
      id,
      type: source.type,
      name: isVariant ? variantName(this.components, source.parentId!, id) : properties.name,
      parentId: source.parentId,
      children: this.childrenOf(id),
      properties,
      transform: derived.transform,
      absoluteTransform: derived.transform,
      box,
      bounds: transformRect(derived.transform, box),
      visible: derived.visible,
      locked: derived.locked,
      ...aboutInstance(source.shown?.content.root),
    };
  }

  private innerNode(id: string): SceneNode | undefined {
    const layer = this.layerOf(id);
    const { instanceId } = splitId(id);
    const instance = this.derived.get(instanceId);
    if (!layer || !instance) return undefined;
    const { type, properties, derived, box, children, parentPath, master } = layer;
    const transform = multiplyMatrix(instance.transform, derived.transform);
    return {
      id,
      type,
      name: properties.name,
      parentId: joinId(instanceId, parentPath ?? ''),
      children: children.map(({ path }) => joinId(instanceId, path)),
      properties,
      transform,
      absoluteTransform: transform,
      box,
      bounds: transformRect(transform, box),
      visible: instance.visible && derived.visible,
      locked: instance.locked || derived.locked,
      ...aboutInstance(layer),
      master,
    };
  }

  /** A layer inside of an instance, or the instance itself, as it was worked out. */
  layerOf(id: string): InstanceLayer | undefined {
    const { instanceId, path } = splitId(id);
    return this.sources.get(instanceId)?.shown?.content.layer(path);
  }

  /** Every component that an instance on this page has something of. */
  componentsIn(id: string): ReadonlySet<string> {
    return this.sources.get(id)?.shown?.content.uses ?? new Set();
  }

  /**
   * What an instance on this page changes. `path` leads to the layer that it is about now, which
   * is another one than in the key after the instance was given another component. It is missing
   * while there is no such layer.
   */
  changesOf(instanceId: string): InstanceChange[] {
    const { stored, shown } = this.sources.get(instanceId) ?? {};
    if (!stored || !shown) return [];
    return Object.entries(stored.properties.overrides).flatMap(([key, value]): InstanceChange[] => {
      const target = parseOverrideKey(key);
      if (!target) return [];
      let path: string | undefined = '';
      for (const id of target.path ? target.path.split('/') : []) {
        const component: string | undefined = shown.content.layer(path)?.component;
        const info: ComponentInfo | undefined =
          component === undefined ? undefined : this.components.info(component);
        const match: string | undefined = !info || info.layers.has(id)
          ? id
          : this.components.counterpart(id, info).id;
        path = match && (path ? `${path}/${match}` : match);
        if (path === undefined || !shown.content.layer(path)) return [{ ...target, key, value, path: undefined }];
      }
      return [{ ...target, key, value, path }];
    });
  }

  /** What an instance on this page is stored as, before it takes over the look of its component. */
  storedInstance(id: string): StoredInstance | undefined {
    return this.sources.get(id)?.stored;
  }

  /** A component on its own, for a picture of it. It can be on any page. */
  componentCutOut(id: string): CutOut | undefined {
    const content = this.resolver.contentOf(id);
    if (!content?.root.reach) return undefined;
    const { x, y, width, height } = content.root.reach;
    return { nodes: content.nodes, area: { x, y, width, height } };
  }

  /** The nodes directly on the page, back to front. */
  topLevel(): readonly string[] {
    return this.childrenOf(this.page);
  }

  childrenOf(id: string | null): readonly string[] {
    if (id === null) return this.rootIds;
    const layer = this.layerOf(id);
    if (!layer) return this.sources.get(id)?.children ?? [];
    const { instanceId } = splitId(id);
    return layer.children.map(({ path }) => joinId(instanceId, path));
  }

  /** Painted nodes, back to front. */
  getRenderTree(): RenderNode[] {
    return this.paintOrder.map((id) => this.renderNodes.get(id)!);
  }

  /**
   * What to paint, and where, to show nothing but these layers. Whatever their ancestors do to
   * them, such as clipping, is left out. Nothing when all of them are hidden.
   */
  cutOut(ids: readonly string[]): CutOut | undefined {
    const wanted = new Set(ids);
    const roots = ids.filter((id) => {
      const parent = this.parentOf(id);
      return this.isVisible(id) && !(parent && this.isWithin(parent, wanted));
    });
    const nodes: RenderNode[] = [];
    const areas: Rect[] = [];
    roots.sort((a, b) => (this.position(a) ?? 0) - (this.position(b) ?? 0));
    for (const root of roots) {
      const inherited = this.inheritedScopes(root);
      for (const node of this.worldNodes(root)) {
        const scopes = node.scopes.slice(inherited);
        nodes.push({ ...node, scopes });
        const area = clippedTo(scopes, this.painted(node));
        if (area) areas.push(area);
      }
      const { type, bounds } = this.getNode(root)!;
      if (type !== 'PAGE') areas.push(bounds);
    }
    const area = unionRects(areas);
    return area && { nodes, area };
  }

  /** From the outermost ancestor on the page down to the node itself. */
  pathTo(id: string): string[] {
    const path: string[] = [];
    for (let current: string | null = id; current && current !== this.page; ) {
      path.unshift(current);
      current = this.parentOf(current);
    }
    return path;
  }

  isWithin(id: string, ancestors: ReadonlySet<string>): boolean {
    for (let current: string | null = id; current; ) {
      if (ancestors.has(current)) return true;
      current = this.parentOf(current);
    }
    return false;
  }

  /** Tells where pictures can be seen. One that is not known yet counts as solid. */
  alphaOf?: (hash: string) => PictureAlpha | undefined;

  /**
   * The frontmost painted node whose real shape is under the point. Pictures are looked through
   * where they are transparent.
   */
  hitTest(point: Point, options: HitOptions = {}): string | undefined {
    const { tolerance = 0, ignore } = options;
    const candidates = this.index
      .search({
        minX: point.x - tolerance,
        minY: point.y - tolerance,
        maxX: point.x + tolerance,
        maxY: point.y + tolerance,
      })
      .sort((a, b) => this.rank.get(b.id)! - this.rank.get(a.id)!);
    for (const { id } of candidates) {
      if (this.derived.get(id)!.locked || (ignore && this.isWithin(id, ignore))) continue;
      const content = this.sources.get(id)!.shown?.content;
      if (content) {
        const path = this.hitInside(id, content, point, options);
        if (path !== undefined) return joinId(id, path);
      } else if (
        this.touches(id, this.renderNodes.get(id)!, this.outlineOf(id), point, options)
      )
        return id;
    }
    return undefined;
  }

  /** The frontmost layer of an instance under the point, as the way to it. */
  private hitInside(
    id: string,
    { nodes, layer }: InstanceContent,
    point: Point,
    options: HitOptions,
  ): string | undefined {
    if (!insideClips(this.derived.get(id)!.scopes, point)) return undefined;
    const local = applyMatrix(invertMatrix(this.derived.get(id)!.transform), point);
    return [...nodes].reverse().find((node) => {
      const { derived, outline } = layer(node.id)!;
      const own = joinId(id, node.id);
      return !derived.locked && this.touches(own, node, outline, local, options);
    })?.id;
  }

  private touches(
    id: string,
    node: RenderNode,
    outline: Outline | undefined,
    point: Point,
    { tolerance = 0, solid }: HitOptions,
  ): boolean {
    return touches(node, outline, point, tolerance, (local) => {
      if (node.text || isSeenAt(node.fills!, local, tolerance, this.alphaOf)) return true;
      return solid !== undefined && this.isWithin(id, solid);
    });
  }

  /** The deepest unlocked container of one of the given types whose box covers the point. */
  containerAt(point: Point, accepts: (node: SceneNode) => boolean): string | undefined {
    const hits = this.index.search({
      minX: point.x,
      minY: point.y,
      maxX: point.x,
      maxY: point.y,
    });
    hits.sort((a, b) => this.rank.get(b.id)! - this.rank.get(a.id)!);
    for (const { id } of hits) {
      const node = this.getNode(id)!;
      if (node.locked || !accepts(node)) continue;
      const local = applyMatrix(invertMatrix(node.transform), point);
      const inside =
        local.x >= 0 &&
        local.y >= 0 &&
        local.x <= node.box.width &&
        local.y <= node.box.height &&
        insideClips(this.derived.get(id)!.scopes, point);
      if (inside) return id;
    }
    return undefined;
  }

  /** Whether any part of the node's box lies inside the rectangle. */
  intersects(id: string, rect: Rect): boolean {
    const node = this.getNode(id);
    if (!node) return false;
    const corners = rectCorners(node.box).map((corner) => applyMatrix(node.transform, corner));
    return convexIntersectsRect(corners, rect);
  }

  private rootIds: string[] = [];

  private parentOf(id: string): string | null {
    const { instanceId, path } = splitId(id);
    if (!path) return this.sources.get(id)?.parentId ?? null;
    return joinId(instanceId, this.layerOf(id)?.parentPath ?? '');
  }

  private isVisible(id: string): boolean {
    const { instanceId, path } = splitId(id);
    const isShown = this.derived.get(instanceId)?.visible ?? false;
    return path ? isShown && (this.layerOf(id)?.derived.visible ?? false) : isShown;
  }

  /** How many of the scopes of a layer come from what is around it. */
  private inheritedScopes(id: string): number {
    const { instanceId, path } = splitId(id);
    if (path) {
      const { parentPath } = this.layerOf(id)!;
      const around = this.layerOf(joinId(instanceId, parentPath ?? ''))!;
      return this.derived.get(instanceId)!.scopes.length + around.derived.childScopes.length;
    }
    const parent = this.sources.get(id)!.parentId;
    return parent === null ? 0 : this.derived.get(parent)!.childScopes.length;
  }

  /** Everything that is painted for a layer and what is inside it, back to front. */
  private worldNodes(id: string): RenderNode[] {
    const { instanceId, path } = splitId(id);
    const result: RenderNode[] = [];
    if (path) {
      const inside = pathsWithin(this.layerOf(id)!);
      const node = this.renderNodes.get(instanceId)!;
      const content = node.content!.filter((part) => inside.has(part.id));
      return [...expandNode({ ...node, content })];
    }
    const visit = (current: string) => {
      const node = this.renderNodes.get(current);
      if (node && this.derived.get(current)!.visible) result.push(...expandNode(node));
      for (const child of this.sources.get(current)?.children ?? []) visit(child);
    };
    visit(id);
    return result;
  }

  /** Where a layer, or else the first thing inside it, comes in the paint order. */
  private position(id: string): number | undefined {
    const { instanceId, path } = splitId(id);
    if (path) {
      const { content } = this.sources.get(instanceId)!.shown!;
      const inside = pathsWithin(this.layerOf(id)!);
      const at = content.nodes.findIndex((node) => inside.has(node.id));
      return (this.rank.get(instanceId) ?? 0) + (at + 1) / (content.nodes.length + 1);
    }
    const own = this.rank.get(id);
    if (own !== undefined) return own;
    for (const child of this.childrenOf(id)) {
      const inside = this.position(child);
      if (inside !== undefined) return inside;
    }
    return undefined;
  }

  /** The world box around what is really painted. `paintBounds` is quicker and leaves some room. */
  private painted(node: RenderNode): Rect {
    const ink = node.text && this.shaper?.ink(node.text);
    const more = ink ? transformRect(node.transform, ink) : strokeBounds(node);
    return more ? unionRect(node.bounds, more) : node.bounds;
  }

  private boxOf(id: string): Rect {
    const source = this.sources.get(id)!;
    const { width, height } = (source.shown?.placed ?? source.properties).bounds;
    if (source.type !== 'GROUP') return { x: 0, y: 0, width, height };
    const known = this.groupBoxes.get(id);
    if (known) return known;
    const box = unionRects(
      source.children
        .filter((child) => this.sources.has(child))
        .map((child) => {
          const { shown, properties } = this.sources.get(child)!;
          return transformRect(localTransform(shown?.placed ?? properties), this.boxOf(child));
        }),
    ) ?? { x: 0, y: 0, width, height };
    this.groupBoxes.set(id, box);
    return box;
  }

  private loadEverything(): string[] {
    this.sources.clear();
    this.derived.clear();
    this.outlines.clear();
    this.instances.clear();
    this.rootIds = this.store.getChildren();
    const top = this.page === null ? this.rootIds : [this.page];
    for (const id of top) this.load(id, null);
    return top;
  }

  private loadChanges(changed: ReadonlySet<string> | 'all'): Iterable<string> {
    for (const parent of this.dirtyParents) {
      const source = parent === null ? undefined : this.sources.get(parent);
      if (parent !== null && !source) continue;
      const children = this.store.getChildren(parent ?? undefined);
      if (source) source.children = children;
      else {
        this.rootIds = children;
        if (this.page !== null) continue;
      }
      for (const child of children) {
        const known = this.sources.get(child);
        if (known && known.parentId === parent) continue;
        this.load(child, parent);
        this.dirtyBranches.add(child);
      }
    }
    for (const id of this.dirty) {
      const source = this.sources.get(id);
      const node = source && this.store.getNode(id, false);
      if (!node) continue;
      // Instances may find themselves inside of a component now, or no longer.
      if (source.type !== node.type) this.instancesWithin(id).forEach((inside) => this.resolve(inside));
      const wasInstance = source.shown !== undefined;
      source.type = node.type;
      source.properties = node.properties;
      this.look(id, source);
      this.outlines.delete(id);
      // Its component has a say in how large it is and what it cuts off.
      if (wasInstance || source.shown) this.dirtyBranches.add(id);
    }
    for (const id of this.instances) {
      const uses = this.sources.get(id)?.shown?.content.uses;
      if (uses && !this.dirty.has(id) && (changed === 'all' || isAny(uses, changed))) this.resolve(id);
    }
    return this.dirtyBranches;
  }

  private load(id: string, parentId: string | null): void {
    const node = this.store.getNode(id, false);
    if (!node) return;
    const children = this.store.getChildren(id);
    const source: Source = { type: node.type, parentId, children, properties: node.properties };
    this.sources.set(id, source);
    this.look(id, source);
    this.outlines.delete(id);
    for (const child of children) this.load(child, id);
  }

  /** Completes what the document says about a layer with what follows from it. */
  private look(id: string, source: Source): void {
    const { type, properties } = source;
    delete source.stored;
    delete source.shown;
    this.instances.delete(id);
    if (type !== 'INSTANCE' || !properties.componentRef) {
      source.properties = fitted(type, properties, this.shaper);
      return;
    }
    this.instances.add(id);
    const within = this.components.componentOf(id);
    source.stored = {
      properties,
      overrides: readOverrides(properties.overrides),
      ...(within ? { within } : {}),
    };
    source.shown = this.resolver.resolve(source.stored);
  }

  /** Works out an instance again, because something else changed than the instance. */
  private resolve(id: string): void {
    const source = this.sources.get(id);
    if (!source?.stored) return;
    const within = this.components.componentOf(id);
    const { properties, overrides } = source.stored;
    source.stored = { properties, overrides, ...(within ? { within } : {}) };
    source.shown = this.resolver.resolve(source.stored);
    this.outlines.delete(id);
    this.dirtyBranches.add(id);
  }

  private instancesWithin(id: string): string[] {
    const around = new Set([id]);
    return [...this.instances].filter((instance) => this.isWithin(instance, around));
  }

  private derive(id: string, withChildren: boolean, touched: Set<string>): void {
    const source = this.sources.get(id);
    if (!source || (touched.has(id) && !withChildren)) return;
    const parent = source.parentId === null ? ROOT : this.derived.get(source.parentId);
    if (!parent) return;
    const { properties, type, shown } = source;
    this.derived.set(
      id,
      deriveNode(parent, type, shown?.placed ?? properties, () => this.outlineOf(id)?.path),
    );
    touched.add(id);
    if (withChildren) for (const child of source.children) this.derive(child, true, touched);
  }

  private publish(touched: Set<string>, restructured: boolean): SceneDiff {
    let upsert: RenderNode[] = [];
    let orderChanged = restructured;
    for (const id of touched) {
      const node = this.renderNodeFor(id);
      const known = this.renderNodes.has(id);
      if (!node) {
        orderChanged ||= known;
        continue;
      }
      orderChanged ||= !known;
      this.renderNodes.set(id, node);
      upsert.push(node);
    }
    const remove: string[] = [];
    let order: string[] | undefined;
    if (orderChanged) {
      order = this.collectOrder();
      const rank = new Map(order.map((id, position) => [id, position]));
      for (const id of this.renderNodes.keys())
        if (!rank.has(id)) {
          remove.push(id);
          this.renderNodes.delete(id);
          this.dropEntry(id);
        }
      this.rank = rank;
      this.paintOrder = order;
      // A deleted node is touched as well, but it is no longer part of the order.
      upsert = upsert.filter((node) => rank.has(node.id));
    }
    this.updateIndex(
      upsert.map(({ id, paintBounds: { x, y, width, height } }) => ({
        id,
        minX: x,
        minY: y,
        maxX: x + width,
        maxY: y + height,
      })),
    );
    return { upsert, remove, ...(order ? { order } : {}) };
  }

  private updateIndex(entries: Entry[]): void {
    const changed = entries.filter((entry) => !isSameEntry(this.entries.get(entry.id), entry));
    const rebuildAll = changed.length > 500 && changed.length > this.entries.size / 2;
    if (rebuildAll) {
      for (const entry of changed) this.entries.set(entry.id, entry);
      this.index.clear();
      this.index.load([...this.entries.values()]);
      return;
    }
    for (const entry of changed) {
      this.dropEntry(entry.id);
      this.entries.set(entry.id, entry);
      this.index.insert(entry);
    }
  }

  private dropEntry(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.index.remove(entry);
    this.entries.delete(id);
  }

  /** Also forgets nodes that are no longer reachable from the page. */
  private collectOrder(): string[] {
    const order: string[] = [];
    const reachable = new Set<string>();
    const visit = (id: string) => {
      const source = this.sources.get(id);
      const derived = this.derived.get(id);
      if (!source || !derived) return;
      reachable.add(id);
      if (derived.visible && this.renderNodes.has(id)) order.push(id);
      for (const child of source.children) visit(child);
    };
    if (this.page !== null) visit(this.page);
    else this.rootIds.forEach(visit);
    for (const id of this.sources.keys())
      if (!reachable.has(id)) {
        this.sources.delete(id);
        this.derived.delete(id);
        this.outlines.delete(id);
        this.instances.delete(id);
      }
    return order;
  }

  private outlineOf(id: string): Outline | undefined {
    const known = this.outlines.get(id);
    if (known) return known;
    const source = this.sources.get(id)!;
    if (source.shown) return source.shown.content.root.outline;
    const outline: Outline | undefined = outlineForNode(source.type, source.properties);
    if (!outline) return undefined;
    this.outlines.set(id, outline);
    return outline;
  }

  private renderNodeFor(id: string): RenderNode | undefined {
    const { type, properties, shown } = this.sources.get(id)!;
    const derived = this.derived.get(id)!;
    if (!shown) return renderNodeOf(id, type, properties, derived, this.outlineOf(id), this.shaper);
    if (!derived.visible) return undefined;
    const { transform, scopes } = derived;
    const { content } = shown;
    const { box, reach = box } = content.root;
    return {
      id,
      path: content.root.outline?.path,
      transform,
      bounds: transformRect(transform, box),
      paintBounds: transformRect(transform, reach),
      scopes,
      content: content.nodes,
    };
  }
}

/** Fainter than this, people take a picture for empty. */
const FAINT = 0.05;

/** Whether something is painted there or, as with thin lines, right next to it. */
function isSeenAt(
  fills: readonly Paint[],
  point: Point,
  tolerance: number,
  alphaOf: SceneGraph['alphaOf'],
): boolean {
  const near = tolerance > 0 ? [0, -tolerance, tolerance] : [0];
  return fills.some(({ image }) => {
    const picture = image && alphaOf?.(image.hash);
    if (!picture) return true;
    const { width, height } = picture;
    const toPicture = invertMatrix(placeImage(image, image.box, picture));
    const isSolid = ({ x, y }: Point) => {
      if (image.mode === 'TILE') return picture.at(modulo(x, width), modulo(y, height)) >= FAINT;
      const isInside = x >= 0 && y >= 0 && x < width && y < height;
      // Filling covers the whole layer, so only rounding can lead outside.
      return (isInside || image.mode === 'FILL') && picture.at(x, y) >= FAINT;
    };
    return near.some((down) =>
      near.some((across) =>
        isSolid(applyMatrix(toPicture, { x: point.x + across, y: point.y + down })),
      ),
    );
  });
}

const modulo = (value: number, size: number) => ((value % size) + size) % size;

/** `isSeen` is asked about points inside of a filled shape, in its own coordinates. */
function touches(
  node: RenderNode,
  outline: Outline | undefined,
  point: Point,
  tolerance: number,
  isSeen: (local: Point) => boolean,
): boolean {
  if (!outline || !insideClips(node.scopes, point)) return false;
  outline.lines ??= flattenPath(outline.path);
  // Mirroring and rotation keep lengths, so distances measured here are world distances.
  const local = applyMatrix(invertMatrix(node.transform), point);
  const filled = node.fills!.length > 0 || node.text !== undefined;
  if (filled && pointInPolylines(outline.lines, local, outline.path.windingRule) && isSeen(local))
    return true;
  if (!node.stroke) return false;
  const reach = node.stroke.align === 'CENTER' ? node.stroke.width / 2 : node.stroke.width;
  // A filled shape is easy to hit already; the extra tolerance is only for bare outlines.
  const allowed = filled ? reach : Math.max(reach, tolerance);
  outline.strokeLines ??= outline.strokePath ? flattenPath(outline.strokePath) : outline.lines;
  return distanceToPolylines(outline.strokeLines, local) <= allowed;
}

function insideClips(scopes: readonly RenderScope[], point: Point): boolean {
  return scopes.every(
    (scope) =>
      scope.kind !== 'clip' ||
      pointInPolylines(
        flattenPath(scope.path),
        applyMatrix(invertMatrix(scope.transform), point),
      ),
  );
}

/** The paths of a layer in an instance and of everything inside it. */
function pathsWithin(layer: InstanceLayer): Set<string> {
  const paths = new Set<string>();
  const visit = ({ path, children }: InstanceLayer) => {
    paths.add(path);
    children.forEach(visit);
  };
  visit(layer);
  return paths;
}

function aboutInstance(layer: InstanceLayer | undefined): Pick<SceneNode, 'component' | 'problem'> {
  if (!layer?.component) return {};
  return { component: layer.component, ...(layer.problem ? { problem: layer.problem } : {}) };
}

/** The part of a box that is left after clipping, or nothing. */
function clippedTo(scopes: readonly RenderScope[], box: Rect): Rect | undefined {
  let { x, y } = box;
  let [right, bottom] = [x + box.width, y + box.height];
  for (const scope of scopes) {
    if (scope.kind !== 'clip') continue;
    const clip = transformRect(scope.transform, pathBounds(scope.path));
    x = Math.max(x, clip.x);
    y = Math.max(y, clip.y);
    right = Math.min(right, clip.x + clip.width);
    bottom = Math.min(bottom, clip.y + clip.height);
  }
  return right < x || bottom < y ? undefined : { x, y, width: right - x, height: bottom - y };
}

function isSameEntry(a: Entry | undefined, b: Entry): boolean {
  return (
    a !== undefined &&
    a.minX === b.minX &&
    a.minY === b.minY &&
    a.maxX === b.maxX &&
    a.maxY === b.maxY
  );
}
