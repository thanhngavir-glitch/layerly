import type { NodeProperties, NodeType } from '@design-studio/document';
import { transformRect, unionRects, type Rect } from '@design-studio/geometry';
import type { RenderNode, TextShaper } from '@design-studio/renderer-api';
import type { ComponentInfo, ComponentLibrary, Master } from './component-library.js';
import { constrained, fitBox, type Fit } from './constraints.js';
import { applyValues, LayerOverrides, wholeText } from './instance-overrides.js';
import { outlineForNode } from './node-shape.js';
import { localTransform } from './node-transform.js';
import {
  deriveNode,
  fitted,
  renderNodeOf,
  ROOT,
  type Derived,
  type Outline,
  type Placed,
} from './render-node.js';
import { fitSize } from './text-block.js';

/** Why an instance cannot show its component. */
export type InstanceProblem = 'missing' | 'cycle' | 'too-large';

/** A layer that an instance shows. It is not in the document; everything follows from it. */
export type InstanceLayer = {
  /** The way from the instance to this layer, as in its id. Empty for the instance itself. */
  path: string;
  parentPath: string | null;
  /** The layer in the document that it is a picture of. */
  master: string;
  type: NodeType;
  properties: NodeProperties;
  children: readonly InstanceLayer[];
  /** Placed in the coordinates of the outermost instance. */
  derived: Derived;
  box: Rect;
  outline?: Outline;
  node?: RenderNode;
  /** The box around everything that is painted here and inside. */
  reach?: Rect;
  /** How many layers there are, this one included. */
  count: number;
  /** The component that an instance shows, also when it cannot. */
  component?: string;
  problem?: InstanceProblem;
};
export type InstanceContent = {
  root: InstanceLayer;
  /** What is painted, back to front, in the coordinates of the instance. */
  nodes: RenderNode[];
  /** Every component that has a say in this. */
  uses: ReadonlySet<string>;
  layer(path: string): InstanceLayer | undefined;
};
/** An instance as it is stored. `within` is the component that it is part of, if any. */
export type StoredInstance = {
  properties: NodeProperties;
  overrides: LayerOverrides;
  within?: string;
};

/** An instance as it looks. */
export type ShownInstance = {
  placed: Placed;
  /** Everything about it. Made when it is asked for, because most instances never are. */
  readonly properties: NodeProperties;
  content: InstanceContent;
};

/** One component on its way into an instance. */
type Level = {
  info: ComponentInfo;
  prefix: string;
  /** What the instances around it change, the outermost one last. */
  stack: LayerOverrides[];
  /** The layers that look different from those in the unchanged component, or have one inside. */
  affected: ReadonlySet<string>;
  uses: Set<string>;
};
type Surroundings = { path: string; derived: Derived; fit?: Fit };

/** More than anyone draws, and few enough to go on working when components multiply. */
const MAX_LAYERS = 20_000;
/** What an instance has for itself instead of taking it over from its component. */
export const INSTANCE_KEYS = [
  'bounds',
  'transform',
  'visible',
  'locked',
  'constraints',
  'lockAspectRatio',
  'exportSettings',
  'layoutAlign',
  'layoutGrow',
  'layoutPositioning',
  'annotations',
  'reactions',
  'variableBindings',
  'overrides',
  'propertyReferences',
  'componentKey',
  'componentProperties',
  'variantProperties',
  'removedFrom',
] as const satisfies readonly (keyof NodeProperties)[];
const CLIP_KEYS = ['clipContent', 'cornerRadius', 'cornerRadii'] as const;

const PLACEHOLDER = {
  fills: [paint(0.18)],
  strokes: [
    {
      weight: 1,
      align: 'INSIDE',
      dashPattern: [4, 4],
      cap: 'NONE',
      join: 'MITER',
      paints: [paint(1)],
    },
  ],
} as unknown as Pick<NodeProperties, 'fills' | 'strokes'>;

function paint(opacity: number) {
  const color = { r: 0.545, g: 0.31, b: 0.937, a: 1 };
  return { type: 'SOLID', color, opacity, visible: true, blendMode: 'NORMAL', stops: [] };
}

/**
 * Works out what instances look like. An instance without changes shares everything with the
 * others of its component, and one with changes shares all the layers that they do not touch.
 */
export class InstanceResolver {
  private readonly plain = new Map<string, InstanceContent>();
  private shaper?: TextShaper;
  private count = 0;

  constructor(private readonly library: ComponentLibrary) {}

  setTextShaper(shaper: TextShaper | undefined): void {
    this.shaper = shaper;
  }

  forget(changed: ReadonlySet<string> | 'all'): void {
    if (changed === 'all') this.plain.clear();
    else for (const [id, { uses }] of this.plain) if (isAny(uses, changed)) this.plain.delete(id);
  }

  resolve(stored: StoredInstance): ShownInstance {
    const { properties: own, overrides, within } = stored;
    const component = own.componentRef!;
    const info = this.library.info(component);
    const isLoop = within !== undefined && this.library.reaches(component, within);
    const problem = !info ? 'missing' : isLoop ? 'cycle' : undefined;
    if (!info || problem) {
      const properties = { ...own, ...PLACEHOLDER };
      const root = this.placeholder(component, properties, { path: '', derived: ROOT }, problem!);
      return shownAs(own, () => properties, contentOf(root, new Set([component])));
    }
    const plain = this.plainContent(info);
    const look = info.root.properties;
    if (overrides.isEmpty)
      return shownAs(placedAs(own, look), () => instanceProperties(own, info, []), plain);
    const uses = new Set(plain.uses);
    const level = this.levelOf(info, '', [overrides], 0, uses);
    this.count = 0;
    // Most instances change something inside, and then all of them look the same from outside.
    if ([...overrides.values.keys()].every((name) => name === 'name')) {
      const content = contentOf(this.shownWhole(plain.root.properties, level, plain.root), uses);
      const properties = () => instanceProperties(own, info, level.stack);
      return shownAs(placedAs(own, look), properties, content);
    }
    const properties = instanceProperties(own, info, level.stack);
    const content = contentOf(this.whole(properties, level, plain.root), uses);
    return shownAs(properties, () => properties, content);
  }

  /** What an instance shows that changes nothing. Nothing when there is no such component. */
  contentOf(component: string): InstanceContent | undefined {
    const info = this.library.info(component);
    return info && this.plainContent(info);
  }

  private plainContent(info: ComponentInfo): InstanceContent {
    const known = this.plain.get(info.id);
    if (known) return known;
    const uses = new Set([info.id]);
    const level = this.levelOf(info, '', [], 0, uses);
    this.count = 0;
    const content = contentOf(this.whole(info.root.properties, level), uses);
    this.plain.set(info.id, content);
    return content;
  }

  /** The outermost instance, whose own placement is left to the page that it is on. */
  private whole(properties: NodeProperties, level: Level, base?: InstanceLayer): InstanceLayer {
    const { width, height } = properties.bounds;
    const bounds = { x: 0, y: 0, width, height };
    const placed = {
      ...properties,
      bounds,
      transform: UNTURNED,
      visible: true,
      locked: false,
      opacity: 1,
    };
    return this.shownWhole(placed, level, base);
  }

  private shownWhole(properties: NodeProperties, level: Level, base?: InstanceLayer): InstanceLayer {
    return this.shown(properties, level, { path: '', derived: ROOT }, null, '', base);
  }

  private levelOf(
    info: ComponentInfo,
    prefix: string,
    stack: LayerOverrides[],
    /** How many of the stack are part of the component around it, not a change to it. */
    given: number,
    uses: Set<string>,
  ): Level {
    const adapted = stack.map((overrides) => this.adapt(overrides, info, uses));
    const affected = new Set<string>();
    const mark = (id: string) => {
      for (let at: string | undefined = id; at !== undefined && !affected.has(at); at = info.parents.get(at))
        affected.add(at);
    };
    for (const { inside, properties } of adapted.slice(given)) {
      for (const id of inside.keys()) mark(id);
      for (const property of properties.keys()) info.bound.get(property)?.forEach(mark);
    }
    return { info, prefix, stack: adapted, affected, uses };
  }

  /** Finds the layers again that were changed while the instance showed another component. */
  private adapt(overrides: LayerOverrides, info: ComponentInfo, uses: Set<string>): LayerOverrides {
    const foreign = [...overrides.inside.keys()].filter((id) => !info.layers.has(id)).sort();
    if (foreign.length === 0) return overrides;
    const own = new LayerOverrides();
    const found = new LayerOverrides();
    for (const id of foreign) {
      const { id: match, owner } = this.library.counterpart(id, info);
      if (owner) uses.add(owner);
      if (!match) continue;
      const known = found.inside.get(match);
      const inside = overrides.inside.get(id)!;
      found.inside.set(match, known ? inside.over(known) : inside);
    }
    for (const [name, value] of overrides.values) own.values.set(name, value);
    for (const [id, value] of overrides.properties) own.properties.set(id, value);
    for (const [id, inside] of overrides.inside)
      if (info.layers.has(id)) own.inside.set(id, inside);
    // What was changed on the very layer counts more than what was changed on its namesake.
    return own.over(found);
  }

  private layer(
    master: Master,
    level: Level,
    around: Surroundings,
    base: InstanceLayer | undefined,
  ): InstanceLayer {
    if (base && !level.affected.has(master.id)) {
      this.count += base.count;
      return base;
    }
    const path = level.prefix + master.id;
    const own = level.stack.flatMap((overrides) => overrides.inside.get(master.id) ?? []);
    if (master.type === 'INSTANCE' && master.properties.componentRef)
      return this.nested(master, path, own, level, around, base);
    let properties = this.look(master, own, level);
    let fit: Fit | undefined;
    if (around.fit) {
      const before = properties;
      if (master.type === 'GROUP') [properties, fit] = this.fitGroup(master, level.info, properties, around.fit);
      else properties = constrained(properties, around.fit);
      if (properties.bounds.width !== before.bounds.width) properties = this.fitted(master.type, properties);
      fit ??= growth(master.properties.bounds, properties.bounds);
    }
    return this.finish(
      { path, parentPath: around.path, master: master.id, type: master.type, properties },
      around,
      base,
      (derived, sameBase) => {
        const inside = { path, derived, ...(fit ? { fit } : {}) };
        return this.inside(master, level, inside, sameBase);
      },
    );
  }

  /** An instance inside of the component. */
  private nested(
    master: Master,
    path: string,
    own: LayerOverrides[],
    level: Level,
    around: Surroundings,
    base: InstanceLayer | undefined,
  ): InstanceLayer {
    const component = this.componentFor(master, own, level);
    level.uses.add(component);
    const info = this.library.info(component);
    const { id: container } = level.info;
    const problem = !info
      ? 'missing'
      : this.library.reaches(component, container)
        ? 'cycle'
        : this.count > MAX_LAYERS
          ? 'too-large'
          : undefined;
    const visible = this.valueOf('visible', master, own, level);
    if (!info || problem) {
      const properties = { ...master.properties, ...PLACEHOLDER, visible: visible as boolean };
      const placed = around.fit ? constrained(properties, around.fit) : properties;
      return this.placeholder(component, placed, around, problem!, path, master.id);
    }
    const inner = this.levelOf(info, `${path}/`, [master.overrides, ...own], 1, level.uses);
    let properties = instanceProperties(master.properties, info, inner.stack);
    if (properties.visible !== visible) properties = { ...properties, visible: visible as boolean };
    if (around.fit) properties = constrained(properties, around.fit);
    const same = base?.component === component && !base.problem ? base : undefined;
    return this.shown(properties, inner, around, around.path, path, same, master.id);
  }

  /** The root of a component as an instance, with everything inside it. */
  private shown(
    properties: NodeProperties,
    level: Level,
    around: Surroundings,
    parentPath: string | null,
    path: string,
    base: InstanceLayer | undefined,
    master = level.info.id,
  ): InstanceLayer {
    const { root, id: component } = level.info;
    const fit = growth(root.properties.bounds, properties.bounds);
    return this.finish(
      { path, parentPath, master, type: 'INSTANCE', properties, component },
      around,
      base,
      (derived, sameBase) =>
        this.inside(root, level, { path, derived, ...(fit ? { fit } : {}) }, sameBase),
    );
  }

  private inside(
    master: Master,
    level: Level,
    around: Surroundings,
    base: InstanceLayer | undefined,
  ): InstanceLayer[] {
    const { layers, parents } = level.info;
    return master.children
      .filter((id) => parents.get(id) === master.id)
      .map((id, index) => this.layer(layers.get(id)!, level, around, base?.children[index]));
  }

  private finish(
    layer: Pick<InstanceLayer, 'path' | 'parentPath' | 'master' | 'type' | 'properties' | 'component'>,
    around: Surroundings,
    base: InstanceLayer | undefined,
    makeChildren: (derived: Derived, sameBase: InstanceLayer | undefined) => InstanceLayer[],
  ): InstanceLayer {
    this.count += 1;
    const { type, properties, path } = layer;
    const outline =
      base && (base.properties === properties || hasSameBox(base.properties, properties))
        ? base.outline
        : outlineForNode(type, properties);
    // Only what is placed the same way can keep the layers inside of it.
    const isPlaced =
      base !== undefined &&
      base.outline === outline &&
      isSame(base.properties, properties, CLIP_KEYS) &&
      isSamePlace(base.properties, properties);
    const derived = isPlaced
      ? base.derived
      : deriveNode(around.derived, type, properties, () => outline?.path);
    const children = makeChildren(derived, isPlaced ? base : undefined);
    const node =
      isPlaced && base.properties === properties
        ? base.node
        : renderNodeOf(path, type, properties, derived, outline, this.shaper);
    const { width, height } = properties.bounds;
    const box =
      (type === 'GROUP' &&
        unionRects(
          children.map((child) => transformRect(localTransform(child.properties), child.box)),
        )) || { x: 0, y: 0, width, height };
    const clips = derived.childScopes.length > derived.scopes.length;
    const reach = derived.visible
      ? unionRects(
          [node?.paintBounds, ...(clips ? [] : children.map((child) => child.reach))].filter(
            (area) => area !== undefined,
          ),
        )
      : undefined;
    return {
      ...layer,
      children,
      derived,
      box,
      ...(outline ? { outline } : {}),
      ...(node ? { node } : {}),
      ...(reach ? { reach } : {}),
      count: 1 + children.reduce((sum, child) => sum + child.count, 0),
    };
  }

  /** Stands in for a component that cannot be shown, so that nothing disappears unnoticed. */
  private placeholder(
    component: string,
    properties: NodeProperties,
    around: Surroundings,
    problem: InstanceProblem,
    path = '',
    master = component,
  ): InstanceLayer {
    const { width, height } = properties.bounds;
    const placed = path
      ? properties
      : {
          ...properties,
          bounds: { x: 0, y: 0, width, height },
          transform: UNTURNED,
          visible: true,
          locked: false,
          opacity: 1,
        };
    const parentPath = path ? around.path : null;
    const layer = { path, parentPath, master, type: 'INSTANCE', properties: placed, component } as const;
    return { ...this.finish(layer, around, undefined, () => []), problem };
  }

  /** A layer with what the instances around it change, before the box around it is resized. */
  private look(master: Master, own: LayerOverrides[], level: Level): NodeProperties {
    const { propertyReferences } = master.properties;
    if (own.length === 0 && !propertyReferences) return master.properties;
    const cached = own.length === 1 && !propertyReferences ? looks.get(own[0]!) : undefined;
    if (cached?.master === master) return cached.properties;
    let properties = master.properties;
    for (const { values } of own) properties = applyValues(properties, values);
    if (propertyReferences?.visible) {
      const visible = this.valueOf('visible', master, own, level);
      if (visible !== properties.visible)
        properties = { ...properties, visible: visible as boolean };
    }
    const characters = propertyReferences?.characters
      ? this.propertyValue(propertyReferences.characters, level)
      : undefined;
    if (typeof characters === 'string' && characters !== properties.characters)
      properties = {
        ...properties,
        characters,
        styledRanges: wholeText(properties, characters.length),
      };
    if (properties !== master.properties) properties = this.fitted(master.type, properties);
    if (own.length === 1 && !propertyReferences) looks.set(own[0]!, { master, properties });
    return properties;
  }

  private valueOf(
    name: 'visible' | 'componentRef',
    { properties }: Master,
    own: LayerOverrides[],
    level: Level,
  ): unknown {
    const property = properties.propertyReferences?.[name];
    const value = property === undefined ? undefined : this.propertyValue(property, level);
    if (value !== undefined && value !== null) return value;
    const outermost = [...own].reverse().find(({ values }) => values.has(name));
    return outermost?.values.get(name) ?? properties[name];
  }

  private componentFor(master: Master, own: LayerOverrides[], level: Level): string {
    const value = this.valueOf('componentRef', master, own, level);
    return typeof value === 'string' ? value : master.properties.componentRef!;
  }

  /** What the outermost instance that has an opinion gives to a component property. */
  private propertyValue(id: string, { stack }: Level): unknown {
    return [...stack].reverse().find(({ properties }) => properties.has(id))?.properties.get(id);
  }

  private fitted(type: NodeType, properties: NodeProperties): NodeProperties {
    return fitted(type, properties, this.shaper);
  }

  /** A group is moved as a whole, and what is inside grows with it. */
  private fitGroup(
    master: Master,
    info: ComponentInfo,
    properties: NodeProperties,
    around: Fit,
  ): [NodeProperties, Fit | undefined] {
    const from = groupBox(master, info);
    const before = transformRect(localTransform(properties), from);
    const after = fitBox(before, properties.constraints, around);
    const { bounds, transform } = properties;
    const moved = {
      ...bounds,
      x: bounds.x + after.x - before.x,
      y: bounds.y + after.y - before.y,
    };
    if (transform.rotation !== 0) {
      moved.x += (after.width - before.width) / 2;
      moved.y += (after.height - before.height) / 2;
      return [{ ...properties, bounds: moved }, undefined];
    }
    const to = {
      ...from,
      width: before.width > 0 ? (from.width * after.width) / before.width : from.width,
      height: before.height > 0 ? (from.height * after.height) / before.height : from.height,
    };
    const isGrown = to.width !== from.width || to.height !== from.height;
    return [{ ...properties, bounds: moved }, isGrown ? { from, to, scales: true } : undefined];
  }
}

const UNTURNED: NodeProperties['transform'] = {
  matrix: [1, 0, 0, 1, 0, 0],
  rotation: 0,
  x: 0,
  y: 0,
};
/** The look of a changed layer, for as long as neither the change nor the layer is another one. */
const looks = new WeakMap<LayerOverrides, { master: Master; properties: NodeProperties }>();

function shownAs(
  { bounds, transform, visible, locked, opacity, clipContent }: Placed,
  read: () => NodeProperties,
  content: InstanceContent,
): ShownInstance {
  let properties: NodeProperties | undefined;
  return {
    placed: { bounds, transform, visible, locked, opacity, clipContent },
    get properties() {
      return (properties ??= read());
    },
    content,
  };
}

/** The part of `instanceProperties` that every instance needs. */
function placedAs(own: NodeProperties, { bounds, opacity, clipContent }: NodeProperties): Placed {
  const { transform, visible, locked } = own;
  return { bounds: fitSize(own, bounds), transform, visible, locked, opacity, clipContent };
}

/** An instance looks like its component, apart from where it is and what it changes. */
export function instanceProperties(
  own: NodeProperties,
  { root, id, title }: Pick<ComponentInfo, 'root' | 'id' | 'title'>,
  stack: readonly LayerOverrides[],
): NodeProperties {
  let result = { ...root.properties, name: title, componentRef: id } as NodeProperties;
  for (const key of INSTANCE_KEYS) (result as Record<string, unknown>)[key] = own[key];
  const { width, height } = root.properties.bounds;
  result.bounds = fitSize(own, { width, height });
  for (const { values } of stack) result = applyValues(result, values);
  return result;
}

function contentOf(root: InstanceLayer, uses: ReadonlySet<string>): InstanceContent {
  const nodes: RenderNode[] = [];
  const collect = (layer: InstanceLayer) => {
    if (layer.node) nodes.push(layer.node);
    if (layer.derived.visible) layer.children.forEach(collect);
  };
  collect(root);
  let layers: Map<string, InstanceLayer> | undefined;
  const layer = (path: string) => {
    if (!layers) {
      const found = new Map<string, InstanceLayer>();
      const visit = (inside: InstanceLayer) => {
        found.set(inside.path, inside);
        inside.children.forEach(visit);
      };
      visit(root);
      layers = found;
    }
    return layers.get(path);
  };
  return { root, nodes, uses, layer };
}

function growth(before: NodeProperties['bounds'], after: NodeProperties['bounds']): Fit | undefined {
  if (before.width === after.width && before.height === after.height) return undefined;
  const boxOf = ({ width, height }: NodeProperties['bounds']) => ({ x: 0, y: 0, width, height });
  return { from: boxOf(before), to: boxOf(after) };
}

function groupBox(group: Master, info: ComponentInfo): Rect {
  const { width, height } = group.properties.bounds;
  if (group.type !== 'GROUP') return { x: 0, y: 0, width, height };
  const boxes = group.children
    .filter((id) => info.parents.get(id) === group.id)
    .map((id) => {
      const child = info.layers.get(id)!;
      return transformRect(localTransform(child.properties), groupBox(child, info));
    });
  return unionRects(boxes) ?? { x: 0, y: 0, width, height };
}

const isSame = (
  a: NodeProperties,
  b: NodeProperties,
  keys: readonly (keyof NodeProperties)[],
): boolean => keys.every((key) => a[key] === b[key]);
const hasSameSize = ({ bounds: a }: NodeProperties, { bounds: b }: NodeProperties): boolean =>
  a.width === b.width && a.height === b.height;
const hasSameBox = (a: NodeProperties, b: NodeProperties): boolean =>
  hasSameSize(a, b) &&
  isSame(a, b, ['cornerRadius', 'cornerRadii', 'vectorNetwork', 'path', 'points', 'sides', 'innerRadiusRatio', 'strokes']);
const isSamePlace = (a: NodeProperties, b: NodeProperties): boolean =>
  hasSameSize(a, b) &&
  a.bounds.x === b.bounds.x &&
  a.bounds.y === b.bounds.y &&
  isSame(a, b, ['transform', 'visible', 'locked', 'opacity']);

export function isAny(ids: ReadonlySet<string>, among: ReadonlySet<string>): boolean {
  for (const id of ids) if (among.has(id)) return true;
  return false;
}
