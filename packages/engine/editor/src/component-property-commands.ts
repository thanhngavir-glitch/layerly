import {
  isInsideInstance,
  joinId,
  overrideKey,
  splitId,
  type ComponentProperty,
  type NodeProperties,
  type PropertyReferences,
} from '@design-studio/document';
import { newId } from '@design-studio/geometry';
import {
  definitionsOf,
  ownerOf,
  propertyTypesFor,
  REFERENCES,
  valuesOf,
  variantsOf,
  variantValue,
  variantWith,
  type LayerPropertyType,
  type PropertyDefinition,
} from '@design-studio/scene';
import type { CommandKit, ComponentCommands } from './component-commands.js';
import { inPaintOrder } from './selection.js';
import { solidPaint, strokeOf } from './tools.js';

const PADDING = 24;
const SET_OUTLINE = strokeOf(solidPaint(0x8b / 255, 0x4f / 255, 0xef / 255), 1, {
  align: 'INSIDE',
  dashPattern: [6, 4],
});
const FIRST_PROPERTY = 'Property 1';
const FIRST_VALUE = 'Default';

/** The properties of components, and the sets of variants that some of them choose from. */
export class ComponentPropertyCommands {
  constructor(
    private readonly kit: CommandKit,
    private readonly components: ComponentCommands,
  ) {}

  private get library() {
    return this.kit.scene.components;
  }

  /** The properties that a component, or an instance of it, has. */
  of(component: string): PropertyDefinition[] {
    const info = this.library.info(component);
    return info ? definitionsOf(this.library, ownerOf(info)) : [];
  }

  // ---- Variants

  canCombine(ids: readonly string[]): boolean {
    const isFree = (id: string) => {
      const node = this.kit.node(id);
      return node?.type === 'COMPONENT' ? !this.setOf(id) : this.components.canCreate([id]);
    };
    return ids.length > 1 && ids.every(isFree);
  }

  /**
   * Makes a set of variants, the lowest layer first, in whatever order they were clicked. Layers
   * that are no components yet become some first.
   */
  combine(ids: readonly string[]): string | undefined {
    if (!this.canCombine(ids)) return undefined;
    let set: string | undefined;
    this.kit.asOneStep(() => {
      const variants = inPaintOrder(this.kit.scene, ids).flatMap((id) =>
        this.kit.node(id)!.type === 'COMPONENT' ? [id] : this.components.createEach([id]),
      );
      set = this.makeSet(variants);
    });
    if (set) this.kit.select([set]);
    return set;
  }

  private makeSet(ids: readonly string[]): string | undefined {
    const { store } = this.kit;
    const names = ids.map((id) => store.getProperty<string>(id, 'name')!);
    const { title, properties, values } = namesOfVariants(names);
    const set = this.kit.wrap(ids, 'COMPONENT_SET', title);
    if (!set) return undefined;
    this.kit.run('combine-variants', () => {
      const { bounds } = this.kit.node(set)!.properties;
      store.setProperty(set, 'bounds', {
        x: bounds.x - PADDING,
        y: bounds.y - PADDING,
        width: bounds.width + PADDING * 2,
        height: bounds.height + PADDING * 2,
      });
      store.setProperty(set, 'cornerRadius', 8);
      store.setProperty(set, 'strokes', [SET_OUTLINE]);
      const keys = properties.map((name) => this.define(set, { type: 'VARIANT', name }));
      ids.forEach((id, index) => {
        const { x, y, ...size } = this.kit.node(id)!.properties.bounds;
        store.setProperty(id, 'bounds', { ...size, x: x + PADDING, y: y + PADDING });
        const own = keys.map((key, at) => [key, values[index]![at]!]);
        store.setProperty(id, 'variantProperties', Object.fromEntries(own));
      });
    });
    this.kit.run('combine-variants', () => ids.forEach((id) => this.joinSet(id, set)));
    return set;
  }

  /** Adds a variant that looks like this one, or like the last one of a set. */
  addVariant(id: string): string | undefined {
    const node = this.kit.node(id);
    if (!node || (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET')) return undefined;
    let added: string | undefined;
    this.kit.asOneStep(() => {
      const set = node.type === 'COMPONENT_SET' ? id : (this.setOf(id) ?? this.makeSet([id]));
      const source = set === id ? variantsOf(this.library, id).at(-1) : id;
      if (!set || !source) return;
      this.kit.run('add-variant', () => {
        const { x, y, width, height } = this.kit.node(source)!.properties.bounds;
        const others = variantsOf(this.library, set).map((each) => this.kit.node(each)!.properties.bounds);
        const isBelow = (other: typeof others[number]) =>
          other.x < x + width && other.x + other.width > x && other.y >= y;
        const top = Math.max(...others.filter(isBelow).map((other) => other.y + other.height)) + PADDING;
        added = this.copyVariant(source, { x, y: top });
        const { bounds } = this.kit.node(set)!.properties;
        const room = Math.max(bounds.height, top + height + PADDING);
        if (room > bounds.height) this.kit.store.setProperty(set, 'bounds', { ...bounds, height: room });
      });
    });
    if (added) this.kit.select([added]);
    return added;
  }

  /** Copies a variant inside its set, and gives it a value that no other one has. */
  copyVariant(id: string, place: Partial<NodeProperties['bounds']>): string {
    const { store } = this.kit;
    const set = this.setOf(id)!;
    const copy = this.components.recreate(id, set, new Map());
    const { bounds } = store.readNode(copy)!.properties;
    store.setProperty(copy, 'bounds', { ...bounds, ...place });
    store.setProperty(copy, 'componentKey', newId());
    const [first, ...others] = this.variantProperties(set);
    if (!first) return copy;
    const taken = new Set(
      store.getChildren(set).map((each) => store.readNode(each)!.properties.variantProperties[first.id]),
    );
    let number = store.getChildren(set).length;
    while (taken.has(`Variant ${number}`)) number += 1;
    const same = others.map(({ id: key }) => [key, variantValue(this.library, id, key)]);
    store.setProperty(copy, 'variantProperties', {
      ...Object.fromEntries(same),
      [first.id]: `Variant ${number}`,
    });
    return copy;
  }

  setOf(id: string): string | undefined {
    const parent = this.kit.store.parentOf(id);
    return parent !== null && this.kit.store.typeOf(parent) === 'COMPONENT_SET' ? parent : undefined;
  }

  private variantProperties(set: string): PropertyDefinition[] {
    return definitionsOf(this.library, set).filter(({ type }) => type === 'VARIANT');
  }

  setValue(variants: readonly string[], property: string, value: string): void {
    const next = value.trim();
    if (!next) return;
    this.kit.run('set-variant', () => {
      for (const id of variants) this.writeValue(id, property, next);
    });
  }

  private writeValue(id: string, property: string, value: string): void {
    const { variantProperties } = this.kit.store.readNode(id)!.properties;
    this.kit.store.setProperty(id, 'variantProperties', { ...variantProperties, [property]: value });
  }

  renameValue(set: string, property: string, from: string, to: string): void {
    const variants = variantsOf(this.library, set);
    this.setValue(
      variants.filter((id) => variantValue(this.library, id, property) === from),
      property,
      to,
    );
  }

  /** The name of a variant says its values, so changing one means changing the other. */
  renameVariant(id: string, name: string): void {
    const set = this.setOf(id);
    if (!set) return;
    const properties = this.variantProperties(set);
    const parts = name.split(',').map((part) => part.split('=').map((side) => side.trim()));
    this.kit.run('set-variant', () => {
      for (const [key = '', value] of parts) {
        const property = properties.find((each) => each.name.toLowerCase() === key.toLowerCase());
        if (property && value) this.writeValue(id, property.id, value);
        else if (!value && key && parts.length === 1 && properties.length === 1)
          this.writeValue(id, properties[0]!.id, key);
      }
    });
  }

  /** Another property for the variants of a set, with one value for all of them to begin with. */
  addVariantProperty(set: string): string | undefined {
    if (this.kit.node(set)?.type !== 'COMPONENT_SET') return undefined;
    let id = '';
    this.kit.run('add-property', () => {
      const names = new Set(definitionsOf(this.library, set).map(({ name }) => name));
      let number = names.size + 1;
      while (names.has(`Property ${number}`)) number += 1;
      id = this.define(set, { type: 'VARIANT', name: `Property ${number}` });
      for (const variant of variantsOf(this.library, set)) this.writeValue(variant, id, FIRST_VALUE);
    });
    return id;
  }

  // ---- Properties that layers follow

  private define(owner: string, definition: Pick<ComponentProperty, 'type' | 'name'>): string {
    // The time comes first, so that properties can be shown in the order they were made in.
    const id = `${Date.now().toString(36)}-${newId()}`;
    const known = Object.keys(this.kit.store.readNode(owner)!.properties.componentProperties);
    const last = known.sort().at(-1);
    const key = last !== undefined && last > id ? `${last}-${newId()}` : id;
    this.kit.store.setEntry(owner, 'componentProperties', key, {
      ...definition,
      defaultValue: null,
      preferredValues: [],
      description: '',
    });
    return key;
  }

  /** What has the properties that a layer could follow. Nothing for layers outside of components. */
  ownerFor(layer: string): string | undefined {
    if (isInsideInstance(layer)) return undefined;
    const component = this.library.componentOf(layer);
    if (component === undefined || component === layer) return undefined;
    return ownerOf(this.library.info(component)!);
  }

  /**
   * Lets a layer follow a property of its component, a new one unless there is one already. In a
   * set, the same layer of the other variants follows it as well.
   */
  follow(layer: string, type: LayerPropertyType, property?: string): string | undefined {
    const owner = this.ownerFor(layer);
    const node = this.kit.node(layer);
    if (!owner || !node || !propertyTypesFor(node.type).includes(type)) return undefined;
    let id = property;
    this.kit.run('follow-property', () => {
      id ??= this.define(owner, { type, name: this.freeName(owner, type, node.name) });
      const component = this.library.componentOf(layer)!;
      for (const variant of owner === component ? [component] : variantsOf(this.library, owner)) {
        const same =
          variant === component
            ? layer
            : this.library.counterpart(layer, this.library.info(variant)!).id;
        if (same) this.refer(same, type, id);
      }
    });
    return id;
  }

  private freeName(owner: string, type: LayerPropertyType, layer: string): string {
    const base = type === 'BOOLEAN' ? `Show ${layer}` : layer;
    const taken = new Set(definitionsOf(this.library, owner).map(({ name }) => name));
    let name = base;
    for (let number = 2; taken.has(name); number += 1) name = `${base} ${number}`;
    return name;
  }

  private refer(layer: string, type: LayerPropertyType, property: string | undefined): void {
    const next = { ...this.referencesOf(layer), [REFERENCES[type]]: property };
    if (property === undefined) delete next[REFERENCES[type]];
    if (Object.keys(next).length > 0) this.kit.store.setProperty(layer, 'propertyReferences', next);
    else this.kit.store.clearProperty(layer, 'propertyReferences');
  }

  private referencesOf(layer: string): PropertyReferences {
    return this.kit.store.getProperty<PropertyReferences>(layer, 'propertyReferences') ?? {};
  }

  /** From now on the layer has a mind of its own again. */
  unfollow(layer: string, type: LayerPropertyType): void {
    this.kit.run('follow-property', () => this.refer(layer, type, undefined));
  }

  renameProperty(owner: string, property: string, name: string): void {
    const next = name.trim();
    const definition = definitionsOf(this.library, owner).find(({ id }) => id === property);
    if (!definition || !next || definition.name === next) return;
    const { id, ...rest } = definition;
    this.kit.run('rename-property', () =>
      this.kit.store.setEntry(owner, 'componentProperties', id, { ...rest, name: next }),
    );
  }

  deleteProperty(owner: string, property: string): void {
    this.kit.run('delete-property', () => {
      const { store } = this.kit;
      for (const component of this.componentsOf(owner)) {
        for (const layer of this.library.info(component)?.bound.get(property) ?? [])
          for (const type of Object.keys(REFERENCES) as LayerPropertyType[])
            if (this.referencesOf(layer)[REFERENCES[type]] === property)
              this.refer(layer, type, undefined);
        const { [property]: value, ...others } = store.readNode(component)!.properties.variantProperties;
        if (value !== undefined) store.setProperty(component, 'variantProperties', others);
      }
      store.setEntry(owner, 'componentProperties', property, undefined);
    });
  }

  private componentsOf(owner: string): string[] {
    return this.kit.node(owner)?.type === 'COMPONENT_SET' ? variantsOf(this.library, owner) : [owner];
  }

  // ---- What instances choose

  /** What an instance shows for a property, or nothing when no layer of it follows the property. */
  valueFor(instance: string, { id, type }: PropertyDefinition): string | boolean | undefined {
    const component = this.kit.node(instance)?.component;
    const info = component === undefined ? undefined : this.library.info(component);
    if (!info) return undefined;
    if (type === 'VARIANT') return variantValue(this.library, info.id, id);
    const [layer] = info.bound.get(id) ?? [];
    const { instanceId, path } = splitId(instance);
    const node = layer && this.kit.node(joinId(instanceId, path ? `${path}/${layer}` : layer));
    if (!node) return undefined;
    if (type === 'BOOLEAN') return node.properties.visible;
    return type === 'TEXT' ? node.properties.characters : node.component;
  }

  /** The values that an instance can choose from. */
  valuesFor(instance: string, property: string): string[] {
    const component = this.kit.node(instance)?.component;
    const set = component === undefined ? undefined : this.library.info(component)?.setId;
    return set ? valuesOf(this.library, set, property) : [];
  }

  /** Gives a value to a property of instances. A variant is another component to show. */
  choose(instances: readonly string[], property: string, value: string | boolean): void {
    this.kit.run('set-property', () => {
      for (const id of instances) {
        const component = this.kit.node(id)?.component;
        const info = component === undefined ? undefined : this.library.info(component);
        const definition = info && this.of(info.id).find((each) => each.id === property);
        if (!info || !definition) continue;
        if (definition.type === 'VARIANT') {
          const next =
            info.setId && variantWith(this.library, info.setId, info.id, property, String(value));
          if (next) this.components.swap([id], next);
          continue;
        }
        const isTooDeep = definition.type === 'INSTANCE_SWAP' && !this.canChoose([id], property, String(value));
        if (isTooDeep || this.valueFor(id, definition) === value) continue;
        const { instanceId, path } = splitId(id);
        const key = overrideKey({ path, kind: 'component', name: property });
        this.kit.store.setEntry(instanceId, 'overrides', key, value);
      }
    });
  }

  /** Whether instances can show a component inside of them without going round in circles. */
  canChoose(instances: readonly string[], property: string, component: string): boolean {
    return instances.every((id) => {
      const { instanceId, path } = splitId(id);
      const shown = this.kit.node(id)?.component;
      const layers = (shown !== undefined && this.library.info(shown)?.bound.get(property)) || [];
      const inside = layers.map((layer) => joinId(instanceId, path ? `${path}/${layer}` : layer));
      return this.components.canSwap(inside, component);
    });
  }

  // ---- Components that change their place

  /** Takes the properties of a component into its new set, and keeps one of each name. */
  joinSet(component: string, set: string): void {
    const { store } = this.kit;
    const known = Object.entries(store.readNode(set)!.properties.componentProperties);
    const own = Object.entries(store.readNode(component)!.properties.componentProperties);
    for (const [id, definition] of own) {
      store.setEntry(component, 'componentProperties', id, undefined);
      if (known.some(([key]) => key === id)) continue;
      const [same] =
        known.find(([, { type, name }]) => type === definition.type && name === definition.name) ?? [];
      if (same === undefined) {
        store.setEntry(set, 'componentProperties', id, definition);
        known.push([id, definition]);
      } else this.replace(component, id, same);
    }
  }

  /** Everything that knew a property by one id knows it by another one now. */
  private replace(component: string, from: string, to: string): void {
    const { store } = this.kit;
    for (const layer of this.library.info(component)?.bound.get(from) ?? []) {
      const next = Object.entries(this.referencesOf(layer)).map(([key, id]) => [key, id === from ? to : id]);
      store.setProperty(layer, 'propertyReferences', Object.fromEntries(next));
    }
    for (const id of store.getNodeIds()) {
      if (store.typeOf(id) !== 'INSTANCE') continue;
      for (const [key, value] of Object.entries(store.readNode(id)!.properties.overrides))
        if (key.endsWith(`#${from}`)) {
          store.setEntry(id, 'overrides', key, undefined);
          store.setEntry(id, 'overrides', `${key.slice(0, -from.length)}${to}`, value);
        }
    }
  }

  /** A component that leaves its set takes along the properties that its layers follow. */
  leaveSet(component: string, set: string): void {
    const { store } = this.kit;
    const { bound = new Map<string, readonly string[]>() } = this.library.info(component) ?? {};
    for (const [id, definition] of Object.entries(store.readNode(set)!.properties.componentProperties))
      if (bound.has(id)) store.setEntry(component, 'componentProperties', id, definition);
  }
}

/**
 * What a set and its variants are called after the names of the components. "Button/Default" and
 * "Button/Pressed" are two values of one property of "Button".
 */
export function namesOfVariants(names: readonly string[]): {
  title: string;
  properties: string[];
  values: string[][];
} {
  const parts = names.map((name) => name.split('/').map((part) => part.trim()));
  const [first] = parts;
  const { length } = first!;
  const isStructured =
    length > 1 &&
    parts.every((each) => each.length === length && each[0] === first![0] && each.every(Boolean));
  if (isStructured)
    return {
      title: first![0]!,
      properties: first!.slice(1).map((_, index) => `Property ${index + 1}`),
      values: parts.map((each) => each.slice(1)),
    };
  const taken = new Set<string>();
  const values = names.map((name, index) => {
    const wanted = index === 0 ? FIRST_VALUE : name;
    const value = taken.has(wanted) || wanted === names[0] ? `Variant ${index + 1}` : wanted;
    taken.add(value);
    return [value];
  });
  return { title: names[0]!, properties: [FIRST_PROPERTY], values };
}
