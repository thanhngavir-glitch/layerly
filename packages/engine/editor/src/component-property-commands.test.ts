import { describe, expect, it } from 'vitest';
import { DocumentStore, joinId, type NodeProperties } from '@design-studio/document';
import { ambiguousVariants } from '@design-studio/scene';
import type { ClipboardPort } from './commands.js';
import { namesOfVariants } from './component-property-commands.js';
import { EditorController } from './controller.js';

const solid = (r = 0, g = 0, b = 0): NodeProperties['fills'] => [
  { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL', stops: [] },
];

function workspace(clipboard?: ClipboardPort) {
  const store = new DocumentStore();
  store.transact('page', () => store.createNode('PAGE', undefined, { name: 'Page 1' }));
  store.undo.clear();
  const controller = new EditorController(store, { mac: true, clipboard });
  controller.resizeView({ width: 1000, height: 800 });
  const { scene, commands } = controller;
  const node = (id: string) => {
    controller.refresh();
    return scene.getNode(id)!;
  };
  const child = (id: string, name: string) => {
    const found = node(id).children.find((each) => node(each).name === name);
    if (!found) throw new Error(`No ${name}`);
    return found;
  };
  const steps = (run: () => void) => {
    const look = () => {
      controller.refresh();
      return JSON.stringify([scene.getRenderTree(), store.toJSON().nodes.map(({ id, properties }) => [id, properties])]);
    };
    const before = look();
    run();
    const after = look();
    expect(commands.undo()).toBe(true);
    expect(look()).toBe(before);
    expect(commands.redo()).toBe(true);
    expect(look()).toBe(after);
  };
  return { store, controller, scene, commands, node, child, steps, properties: commands.properties, components: commands.components };
}
type Workspace = ReturnType<typeof workspace>;

function button(w: Workspace, name: string, x: number, red = 1) {
  const root = w.commands.create('FRAME', { x, y: 100, width: 200, height: 60 });
  w.commands.rename(root, name);
  const plate = w.commands.create('RECTANGLE', { x: 0, y: 0, width: 200, height: 60 }, root);
  const label = w.commands.create('TEXT', { x: 50, y: 20, width: 100, height: 20 }, root);
  w.commands.edit([plate], () => ({ name: 'Plate', fills: solid(red) }));
  w.commands.edit([label], () => ({ name: 'Label', characters: 'Play' }));
  w.components.create([root]);
  return { root, plate, label };
}
/** A set of three states of a button, and an instance that shows the first one. */
function states(w: Workspace) {
  const parts = ['Default', 'Pressed', 'Disabled'].map((state, index) =>
    button(w, `Button/${state}`, 100 + index * 300, 1 - index * 0.3),
  );
  const set = w.properties.combine(parts.map(({ root }) => root))!;
  const [state] = w.properties.of(parts[0]!.root);
  const instance = w.components.placeAt(parts[0]!.root, { x: 500, y: 600 })!;
  return { parts, set, state: state!, instance };
}

describe('names of variants', () => {
  it('reads values from names with slashes', () => {
    expect(namesOfVariants(['Button/Default/Large', 'Button/Pressed/Large'])).toEqual({
      title: 'Button',
      properties: ['Property 1', 'Property 2'],
      values: [['Default', 'Large'], ['Pressed', 'Large']],
    });
  });

  it('gives different values to other names', () => {
    expect(namesOfVariants(['Button', 'Button', 'Hover', 'Hover']).values).toEqual([
      ['Default'], ['Variant 2'], ['Hover'], ['Variant 4'],
    ]);
    expect(namesOfVariants(['A/B', 'C/D'])).toMatchObject({ title: 'A/B', values: [['Default'], ['C/D']] });
  });
});

describe('sets of variants', () => {
  it('are made of components without moving them', () => {
    const w = workspace();
    const ids = [button(w, 'Button/Default', 100).root, button(w, 'Button/Pressed', 400).root];
    const before = ids.map((id) => w.node(id).bounds);
    let set = '';
    w.steps(() => void (set = w.properties.combine(ids)!));
    expect(w.node(set)).toMatchObject({ type: 'COMPONENT_SET', name: 'Button', children: ids });
    expect(ids.map((id) => w.node(id).bounds)).toEqual(before);
    expect(ids.map((id) => w.node(id).name)).toEqual(['Property 1=Default', 'Property 1=Pressed']);
  });

  it('begin with the lowest layer, whichever was clicked first', () => {
    const w = workspace();
    const [first, second] = [button(w, 'Button', 100).root, button(w, 'Flat', 400).root];
    const set = w.properties.combine([second, first])!;
    expect(w.node(set)).toMatchObject({ name: 'Button', children: [first, second] });
    expect(w.node(first).name).toBe('Property 1=Default');
    expect(w.node(second).name).toBe('Property 1=Flat');
  });

  it('are made of plain frames in one step', () => {
    const w = workspace();
    const ids = [0, 300].map((x) => w.commands.create('FRAME', { x, y: 0, width: 50, height: 50 }));
    let set = '';
    w.steps(() => void (set = w.properties.combine(ids)!));
    expect(w.node(set).children.map((id) => w.node(id).type)).toEqual(['COMPONENT', 'COMPONENT']);
  });

  it('get another variant below, also from a component on its own', () => {
    const w = workspace();
    const { root } = button(w, 'Button', 100);
    let added = '';
    w.steps(() => void (added = w.properties.addVariant(root)!));
    const set = w.node(root).parentId!;
    expect(w.node(set)).toMatchObject({ type: 'COMPONENT_SET', name: 'Button', children: [root, added] });
    expect(w.node(added).bounds.y).toBe(w.node(root).bounds.y + 84);
    expect(w.node(added).name).toBe('Property 1=Variant 2');
    const { bounds } = w.node(set);
    expect(bounds.y + bounds.height).toBe(w.node(added).bounds.y + 84);
    w.controller.selection.set([added]);
    w.commands.duplicate();
    expect(w.node(set).children).toHaveLength(3);
    expect(ambiguousVariants(w.scene.components, set)).toEqual([]);
  });

  it('let an instance change its variant and keep what it changed', () => {
    const w = workspace();
    const { parts, state, instance } = states(w);
    expect(w.properties.valuesFor(instance, state.id)).toEqual(['Default', 'Pressed', 'Disabled']);
    w.commands.typeText(joinId(instance, parts[0]!.label), 0, 4, 'Shop');
    w.steps(() => w.properties.choose([instance], state.id, 'Pressed'));
    expect(w.node(instance).component).toBe(parts[1]!.root);
    expect(w.node(w.child(instance, 'Label')).properties.characters).toBe('Shop');
    expect(w.node(w.child(instance, 'Plate')).properties.fills[0]!.color!.r).toBeCloseTo(0.7);
    w.properties.choose([instance], state.id, 'Default');
    expect(w.node(joinId(instance, parts[0]!.label)).properties.characters).toBe('Shop');
  });

  it('find the variant that has the most in common', () => {
    const w = workspace();
    const ids = ['S/A', 'S/B', 'L/A', 'L/B'].map((name, index) => button(w, `Button/${name}`, index * 300).root);
    w.properties.combine(ids);
    const [size, state] = w.properties.of(ids[0]!);
    const instance = w.components.placeAt(ids[1]!, { x: 500, y: 600 })!;
    w.properties.choose([instance], size!.id, 'L');
    expect(w.node(instance).component).toBe(ids[3]);
    w.properties.choose([instance], state!.id, 'A');
    expect(w.node(instance).component).toBe(ids[2]);
  });

  it('rename properties and values, also through the name of a variant', () => {
    const w = workspace();
    const { set, state, parts } = states(w);
    w.steps(() => w.properties.renameProperty(set, state.id, 'State'));
    w.steps(() => w.properties.renameValue(set, state.id, 'Pressed', 'Down'));
    expect(w.node(parts[1]!.root).name).toBe('State=Down');
    w.commands.rename(parts[1]!.root, 'state = Held');
    expect(w.node(parts[1]!.root).name).toBe('State=Held');
    w.commands.rename(parts[1]!.root, 'Default');
    expect(ambiguousVariants(w.scene.components, set)).toEqual(['State=Default']);
    const size = w.properties.addVariantProperty(set)!;
    expect(w.node(parts[0]!.root).name).toBe('State=Default, Property 2=Default');
    w.steps(() => w.properties.deleteProperty(set, size));
    expect(w.node(parts[0]!.root).name).toBe('State=Default');
  });

  it('take in components that are dragged into them, and nothing else', () => {
    const w = workspace();
    const { set, parts, state } = states(w);
    const { root } = button(w, 'Hover', 100);
    const other = w.commands.create('RECTANGLE', { x: 0, y: 500, width: 10, height: 10 });
    w.commands.reparent([root], set);
    w.commands.reparent([other], set);
    w.commands.group([parts[0]!.root, parts[1]!.root]);
    expect(w.node(set).children).toEqual([...parts.map((part) => part.root), root]);
    expect(w.node(root).name).toBe(`${state.name}=Hover`);
  });

  it('go when their last variant leaves, and come back as a whole after they were deleted', () => {
    const w = workspace();
    const { set, parts, instance } = states(w);
    w.commands.delete([set]);
    expect(w.components.stateOf(parts[0]!.root)).toBe('removed');
    w.components.restore(parts[0]!.root, instance);
    expect(w.node(set).children).toHaveLength(3);
    w.commands.delete([parts[0]!.root]);
    expect(w.node(set).children).toHaveLength(2);
    expect(w.properties.valuesFor(instance, w.properties.of(parts[0]!.root)[0]!.id)).toEqual(['Pressed', 'Disabled']);
    w.components.restore(parts[0]!.root, instance);
    expect(w.node(parts[0]!.root).parentId).toBe(set);
    for (const { root } of parts) w.commands.reparent([root], w.controller.pageId!);
    expect(w.node(set)).toBeUndefined();
  });

  it('are copied into another file with their instances', () => {
    let stored = '';
    const clipboard = {
      read: () => JSON.parse(stored),
      write: (content: unknown) => void (stored = JSON.stringify(content)),
    };
    const w = workspace(clipboard);
    const { parts, set, instance, state } = states(w);
    const text = w.properties.follow(parts[0]!.label, 'TEXT')!;
    w.properties.choose([instance], text, 'Shop');
    w.controller.selection.set([set, instance]);
    w.commands.copy();
    const other = workspace(clipboard);
    const [copy, copied] = other.commands.paste();
    expect(other.node(copy!)).toMatchObject({ type: 'COMPONENT_SET', name: 'Button' });
    expect(other.node(copied!).component).toBe(other.node(copy!).children[0]);
    expect(other.node(other.child(copied!, 'Label')).properties.characters).toBe('Shop');
    other.properties.choose([copied!], state.id, 'Pressed');
    expect(other.node(copied!).component).toBe(other.node(copy!).children[1]);
    expect(other.node(other.child(copied!, 'Label')).properties.characters).toBe('Shop');
  });
});

describe('properties that layers follow', () => {
  it('are shared by the variants, set by an instance and kept with another variant', () => {
    const w = workspace();
    const { parts, state, instance, set } = states(w);
    let text = '';
    w.steps(() => void (text = w.properties.follow(parts[0]!.label, 'TEXT')!));
    const shown = w.properties.follow(parts[0]!.label, 'BOOLEAN')!;
    expect(w.properties.of(parts[2]!.root).map(({ name }) => name)).toEqual(['Property 1', 'Label', 'Show Label']);
    expect(w.node(parts[2]!.label).properties.propertyReferences).toEqual({ characters: text, visible: shown });
    const [, label, visible] = w.properties.of(parts[0]!.root);
    expect(w.properties.valueFor(instance, label!)).toBe('Play');
    w.steps(() => w.properties.choose([instance], text, 'Shop'));
    w.properties.choose([instance], shown, false);
    w.properties.choose([instance], state.id, 'Disabled');
    expect(w.properties.valueFor(instance, label!)).toBe('Shop');
    expect(w.properties.valueFor(instance, visible!)).toBe(false);
    expect(w.node(joinId(instance, parts[2]!.label))).toMatchObject({ visible: false, properties: { characters: 'Shop' } });
    // Without the property the layer shows what the component says.
    w.steps(() => w.properties.deleteProperty(set, text));
    expect(w.node(joinId(instance, parts[2]!.label)).properties.characters).toBe('Play');
    expect(w.node(parts[1]!.label).properties.propertyReferences).toEqual({ visible: shown });
  });

  it('follow the component until an instance says something else', () => {
    const w = workspace();
    const { root, label } = button(w, 'Button', 100);
    const property = w.properties.follow(label, 'TEXT')!;
    const [definition] = w.properties.of(root);
    const [first, second] = [300, 500].map((y) => w.components.placeAt(root, { x: 200, y })!);
    w.commands.typeText(joinId(first!, label), 0, 4, 'Shop');
    w.commands.typeText(label, 0, 4, 'Go');
    expect(w.properties.valueFor(first!, definition!)).toBe('Shop');
    expect(w.properties.valueFor(second!, definition!)).toBe('Go');
    expect(w.scene.storedInstance(first!)!.properties.overrides).toEqual({ [`#${property}`]: 'Shop' });
    w.components.reset([first!]);
    expect(w.properties.valueFor(first!, definition!)).toBe('Go');
  });

  it('swap the instance inside of a component, but never into a circle', () => {
    const w = workspace();
    const icons = ['Coin', 'Gem'].map((name, index) => button(w, name, 100 + index * 300).root);
    const { root } = button(w, 'Row', 900);
    const icon = w.components.placeAt(icons[0]!, { x: 1000, y: 130 })!;
    w.commands.reparent([icon], root);
    const property = w.properties.follow(icon, 'INSTANCE_SWAP')!;
    const instance = w.components.placeAt(root, { x: 500, y: 600 })!;
    w.steps(() => w.properties.choose([instance], property, icons[1]!));
    expect(w.node(joinId(instance, icon)).component).toBe(icons[1]);
    w.properties.choose([instance], property, root);
    expect(w.node(joinId(instance, icon)).component).toBe(icons[1]);
  });

  it('mean the same for another component with a property of that name', () => {
    const w = workspace();
    const [first, second] = ['Button', 'Tab'].map((name, index) => button(w, name, 100 + index * 300));
    const text = w.properties.follow(first!.label, 'TEXT')!;
    w.properties.follow(second!.label, 'TEXT');
    const instance = w.components.placeAt(first!.root, { x: 500, y: 600 })!;
    w.properties.choose([instance], text, 'Shop');
    w.components.swap([instance], second!.root);
    expect(w.node(joinId(instance, second!.label)).properties.characters).toBe('Shop');
  });

  it('become one when components with the same ones are combined, and stay with one that leaves', () => {
    const w = workspace();
    const parts = ['Button/A', 'Button/B'].map((name, index) => button(w, name, 100 + index * 300));
    const [, text] = parts.map(({ label }) => w.properties.follow(label, 'TEXT')!);
    const instance = w.components.placeAt(parts[1]!.root, { x: 500, y: 600 })!;
    w.properties.choose([instance], text!, 'Shop');
    w.steps(() => void w.properties.combine(parts.map(({ root }) => root)));
    const definitions = w.properties.of(parts[0]!.root);
    expect(definitions.filter(({ type }) => type === 'TEXT')).toHaveLength(1);
    expect(w.node(joinId(instance, parts[1]!.label)).properties.characters).toBe('Shop');
    w.commands.reparent([parts[1]!.root], w.controller.pageId!);
    expect(w.properties.of(parts[1]!.root).map(({ name }) => name)).toEqual(['Label']);
    expect(w.node(joinId(instance, parts[1]!.label)).properties.characters).toBe('Shop');
  });
});
