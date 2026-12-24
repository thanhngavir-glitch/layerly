import RBush from 'rbush';
import type { DocumentStore, NodeProperties, NodeType } from '@design-studio/document';
import {
  applyMatrix,
  convexIntersectsRect,
  distanceToPolylines,
  flattenPath,
  identityMatrix,
  invertMatrix,
  multiplyMatrix,
  outsetRect,
  pathBounds,
  pointInPolylines,
  rectCorners,
  transformRect,
  unionRect,
  unionRects,
  type Matrix,
  type Point,
  type Polyline,
  type Rect,
} from '@design-studio/geometry';
import type { RenderNode, RenderScope, SceneDiff, TextShaper } from '@design-studio/renderer-api';
import {
  cornerRadii,
  outlineForNode,
  renderPaints,
  renderStroke,
  strokeReach,
  type NodeOutline,
} from './node-shape.js';
import { localTransform } from './node-transform.js';
import { strokeBounds } from './stroke-bounds.js';
import { fitTo, textBlock } from './text-block.js';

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
};
export type CutOut = { nodes: RenderNode[]; area: Rect };
export type HitOptions = {
  /** How far, in world units, the pointer may be from a thin outline. */
  tolerance?: number;
  /** Nodes to look through, together with everything inside them. */
  ignore?: ReadonlySet<string>;
};

type Source = {
  type: NodeType;
  parentId: string | null;
  children: string[];
  properties: NodeProperties;
};
type Derived = {
  transform: Matrix;
  visible: boolean;
  locked: boolean;
  scopes: readonly RenderScope[];
  childScopes: readonly RenderScope[];
};
/** The flattened lines are for picking and made when they are needed. */
type Outline = NodeOutline & { lines?: Polyline[]; strokeLines?: Polyline[] };
type Entry = { id: string; minX: number; minY: number; maxX: number; maxY: number };

const ROOT: Derived = {
  transform: identityMatrix(),
  visible: true,
  locked: false,
  scopes: [],
  childScopes: [],
};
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
  private reset = true;
  private page: string | null = null;
  private revision = 0;
  private shaper?: TextShaper;
  private readonly unsubscribe: () => void;

  constructor(private readonly store: DocumentStore) {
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
  }

  /** Grows whenever `rebuild` finds a change, so views know when to read again. */
  get version(): number {
    return this.revision;
  }

  /** Whether the document changed since the last `rebuild`. */
  get stale(): boolean {
    return this.reset || this.dirty.size + this.dirtyBranches.size + this.dirtyParents.size > 0;
  }

  get pageId(): string | null {
    return this.page;
  }

  /** From now on texts are as large as this shaper says. Call it again when fonts have arrived. */
  setTextShaper(shaper: TextShaper | undefined): void {
    this.shaper = shaper;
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
    const branches = this.reset ? this.loadEverything() : this.loadChanges();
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
    const source = this.sources.get(id);
    const derived = this.derived.get(id);
    if (!source || !derived) return undefined;
    const box = this.boxOf(id);
    return {
      id,
      type: source.type,
      name: source.properties.name,
      parentId: source.parentId,
      children: source.children,
      properties: source.properties,
      transform: derived.transform,
      absoluteTransform: derived.transform,
      box,
      bounds: transformRect(derived.transform, box),
      visible: derived.visible,
      locked: derived.locked,
    };
  }

  /** The nodes directly on the page, back to front. */
  topLevel(): readonly string[] {
    return this.childrenOf(this.page);
  }

  childrenOf(id: string | null): readonly string[] {
    return id === null ? this.rootIds : (this.sources.get(id)?.children ?? []);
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
      const parent = this.sources.get(id)?.parentId ?? null;
      return this.derived.get(id)?.visible && !(parent && this.isWithin(parent, wanted));
    });
    const nodes: RenderNode[] = [];
    const areas: Rect[] = [];
    roots.sort((a, b) => (this.position(a) ?? 0) - (this.position(b) ?? 0));
    for (const root of roots) {
      const { scopes: own, childScopes } = this.derived.get(root)!;
      const { parentId, type } = this.sources.get(root)!;
      const inherited = parentId === null ? 0 : this.derived.get(parentId)!.childScopes.length;
      const clipsChildren = childScopes.length > own.length;
      const visit = (id: string) => {
        const node = this.renderNodes.get(id);
        if (node && this.derived.get(id)!.visible) {
          const scopes = node.scopes.slice(inherited);
          nodes.push({ ...node, scopes });
          if (id === root || !clipsChildren) {
            const area = clippedTo(scopes, this.painted(node));
            if (area) areas.push(area);
          }
        }
        for (const child of this.childrenOf(id)) visit(child);
      };
      visit(root);
      if (type === 'PAGE') continue;
      areas.push(this.getNode(root)!.bounds);
    }
    const area = unionRects(areas);
    return area && { nodes, area };
  }

  /** From the outermost ancestor on the page down to the node itself. */
  pathTo(id: string): string[] {
    const path: string[] = [];
    for (let current: string | null = id; current && current !== this.page; ) {
      path.unshift(current);
      current = this.sources.get(current)?.parentId ?? null;
    }
    return path;
  }

  isWithin(id: string, ancestors: ReadonlySet<string>): boolean {
    for (let current: string | null = id; current; ) {
      if (ancestors.has(current)) return true;
      current = this.sources.get(current)?.parentId ?? null;
    }
    return false;
  }

  /** The frontmost painted node whose real shape is under the point. */
  hitTest(point: Point, { tolerance = 0, ignore }: HitOptions = {}): string | undefined {
    const candidates = this.index
      .search({
        minX: point.x - tolerance,
        minY: point.y - tolerance,
        maxX: point.x + tolerance,
        maxY: point.y + tolerance,
      })
      .sort((a, b) => this.rank.get(b.id)! - this.rank.get(a.id)!);
    return candidates.find(
      ({ id }) =>
        !this.derived.get(id)!.locked &&
        !(ignore && this.isWithin(id, ignore)) &&
        this.touches(id, point, tolerance),
    )?.id;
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
        this.insideClips(id, point);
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

  /** Where a layer, or else the first thing inside it, comes in the paint order. */
  private position(id: string): number | undefined {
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
    const { width, height } = source.properties.bounds;
    if (source.type !== 'GROUP') return { x: 0, y: 0, width, height };
    const known = this.groupBoxes.get(id);
    if (known) return known;
    const box = unionRects(
      source.children
        .filter((child) => this.sources.has(child))
        .map((child) =>
          transformRect(localTransform(this.sources.get(child)!.properties), this.boxOf(child)),
        ),
    ) ?? { x: 0, y: 0, width, height };
    this.groupBoxes.set(id, box);
    return box;
  }

  private loadEverything(): string[] {
    this.sources.clear();
    this.derived.clear();
    this.outlines.clear();
    this.rootIds = this.store.getChildren();
    const top = this.page === null ? this.rootIds : [this.page];
    for (const id of top) this.load(id, null);
    return top;
  }

  private loadChanges(): Iterable<string> {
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
      source.type = node.type;
      source.properties = this.fitted(node.type, node.properties);
      this.outlines.delete(id);
    }
    return this.dirtyBranches;
  }

  private load(id: string, parentId: string | null): void {
    const node = this.store.getNode(id, false);
    if (!node) return;
    const children = this.store.getChildren(id);
    const properties = this.fitted(node.type, node.properties);
    this.sources.set(id, { type: node.type, parentId, children, properties });
    this.outlines.delete(id);
    for (const child of children) this.load(child, id);
  }

  /**
   * The size of a growing text follows from what it says, so everyone sees the same size even when
   * two people type at once and each stored the size that they saw.
   */
  private fitted(type: NodeType, properties: NodeProperties): NodeProperties {
    if (type !== 'TEXT' || !this.shaper || properties.textAutoResize === 'NONE') return properties;
    const size = this.shaper.measure(textBlock(properties));
    return { ...properties, bounds: fitTo(properties, size) };
  }

  private derive(id: string, withChildren: boolean, touched: Set<string>): void {
    const source = this.sources.get(id);
    if (!source || (touched.has(id) && !withChildren)) return;
    const parent = source.parentId === null ? ROOT : this.derived.get(source.parentId);
    if (!parent) return;
    const { properties, type } = source;
    const isPage = type === 'PAGE';
    const transform = isPage
      ? parent.transform
      : multiplyMatrix(parent.transform, localTransform(properties));
    let scopes = parent.childScopes;
    if (properties.opacity < 1 && !isPage)
      scopes = [...scopes, { kind: 'opacity', opacity: properties.opacity }];
    let childScopes = scopes;
    if (properties.clipContent && type !== 'GROUP' && !isPage) {
      const path = this.outlineOf(id)?.path;
      if (path) childScopes = [...scopes, { kind: 'clip', path, transform }];
    }
    this.derived.set(id, {
      transform,
      visible: parent.visible && properties.visible,
      locked: parent.locked || properties.locked,
      scopes,
      childScopes,
    });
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

  private updateIndex(changed: Entry[]): void {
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
      }
    return order;
  }

  private outlineOf(id: string): Outline | undefined {
    const known = this.outlines.get(id);
    if (known) return known;
    const source = this.sources.get(id)!;
    const outline: Outline | undefined = outlineForNode(source.type, source.properties);
    if (!outline) return undefined;
    this.outlines.set(id, outline);
    return outline;
  }

  private renderNodeFor(id: string): RenderNode | undefined {
    const { type, properties } = this.sources.get(id)!;
    const { visible, transform, scopes } = this.derived.get(id)!;
    if (!visible || type === 'PAGE' || type === 'GROUP') return undefined;
    const { width, height } = properties.bounds;
    const box = { x: 0, y: 0, width, height };
    const rectangular = type !== 'ELLIPSE' && this.isPlainRectangle(type, properties);
    const outline = this.outlineOf(id);
    return {
      id,
      ...(rectangular
        ? { shape: { kind: 'RECT', width, height } as const }
        : type === 'ELLIPSE'
          ? { shape: { kind: 'OVAL', width, height } as const }
          : {}),
      path: outline?.path,
      ...(outline?.strokePath ? { strokePath: outline.strokePath } : {}),
      fills: outline?.hasArea ? renderPaints(properties.fills, box) : [],
      stroke: renderStroke(type, properties, outline?.hasSides),
      transform,
      bounds: transformRect(transform, box),
      paintBounds: transformRect(
        transform,
        type === 'TEXT' ? this.textReach(properties) : outsetRect(box, strokeReach(type, properties)),
      ),
      scopes,
      ...(type === 'TEXT' ? { text: textBlock(properties) } : {}),
    };
  }

  /** Text can be longer than its box, and accents and slanted letters stick out a little. */
  private textReach(properties: NodeProperties): Rect {
    const block = textBlock(properties);
    const { width, height } = block.box;
    const size = this.shaper?.measure(block) ?? block.box;
    const largest = Math.max(...block.runs.map(({ look }) => look.fontSize));
    const spare = Math.max(0, size.height - height);
    return outsetRect(
      { x: 0, y: -spare, width: Math.max(width, size.width), height: height + spare * 2 },
      largest / 2,
    );
  }

  private isPlainRectangle(type: NodeType, properties: NodeProperties): boolean {
    if (type !== 'RECTANGLE' && type !== 'FRAME' && type !== 'SECTION') return false;
    return cornerRadii(properties).every((radius) => radius === 0);
  }

  private touches(id: string, point: Point, tolerance: number): boolean {
    if (!this.insideClips(id, point)) return false;
    const node = this.renderNodes.get(id)!;
    const outline = this.outlineOf(id);
    if (!outline) return false;
    outline.lines ??= flattenPath(outline.path);
    // Mirroring and rotation keep lengths, so distances measured here are world distances.
    const local = applyMatrix(invertMatrix(node.transform), point);
    const filled = node.fills!.length > 0 || node.text !== undefined;
    if (filled && pointInPolylines(outline.lines, local, outline.path.windingRule)) return true;
    if (!node.stroke) return false;
    const reach = node.stroke.align === 'CENTER' ? node.stroke.width / 2 : node.stroke.width;
    // A filled shape is easy to hit already; the extra tolerance is only for bare outlines.
    const allowed = filled ? reach : Math.max(reach, tolerance);
    outline.strokeLines ??= outline.strokePath ? flattenPath(outline.strokePath) : outline.lines;
    return distanceToPolylines(outline.strokeLines, local) <= allowed;
  }

  private insideClips(id: string, point: Point): boolean {
    return this.derived.get(id)!.scopes.every(
      (scope) =>
        scope.kind !== 'clip' ||
        pointInPolylines(
          flattenPath(scope.path),
          applyMatrix(invertMatrix(scope.transform), point),
        ),
    );
  }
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
