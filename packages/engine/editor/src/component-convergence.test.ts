import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DocumentStore, joinId, type NodeProperties } from '@design-studio/document';
import { expandNode } from '@design-studio/renderer-api';
import { EditorController } from './controller.js';

const KINDS = [
  ...['fill-main', 'rename-layer', 'reorder-layers', 'delete-layer', 'add-layer', 'resize-main'],
  ...['nest', 'swap-nested', 'fill-inner', 'type-inner', 'hide-inner', 'resize-instance'],
  ...['swap', 'reset', 'detach', 'delete-main', 'restore', 'duplicate', 'delete-instance'],
  ...['combine', 'add-variant', 'choose', 'follow', 'delete-property', 'leave-set'],
  ...['undo', 'redo', 'sync'],
] as const;
type Operation = { peer: number; kind: (typeof KINDS)[number]; a: number; b: number };
const operations = fc.array(
  fc.record({
    peer: fc.integer({ min: 0, max: 1 }),
    kind: fc.constantFrom(...KINDS),
    a: fc.nat(20),
    b: fc.nat(20),
  }),
  { minLength: 6, maxLength: 30 },
);

const fill = (value: number): NodeProperties['fills'] => [
  {
    ...{ type: 'SOLID', opacity: 1, visible: true, blendMode: 'NORMAL', stops: [] },
    color: { r: (value % 10) / 10, g: (value % 7) / 7, b: 0.5, a: 1 },
  },
];

function open(store: DocumentStore) {
  const controller = new EditorController(store, { mac: true });
  controller.resizeView({ width: 1000, height: 800 });
  controller.refresh();
  return controller;
}
type Controller = ReturnType<typeof open>;

/** Two buttons, a panel that uses the first one, and an instance of each. */
function start(): Uint8Array {
  const store = new DocumentStore(100);
  store.transact('page', () => store.createNode('PAGE', undefined, { name: 'Page 1' }));
  const controller = open(store);
  const { commands } = controller;
  const components = ['Button', 'Badge', 'Panel'].map((name, index) => {
    const root = commands.create('FRAME', { x: index * 300, y: 0, width: 200, height: 60 });
    commands.rename(root, name);
    for (const [at, layer] of ['Plate', 'Label'].entries()) {
      const id = commands.create(at ? 'TEXT' : 'RECTANGLE', { x: 0, y: 0, width: 200 - at * 100, height: 60 }, root);
      commands.edit([id], () => ({ name: layer, ...(at ? { characters: name } : {}) }));
    }
    commands.components.create([root]);
    return root;
  });
  commands.components.placeAt(components[0]!, { x: 700, y: 30 });
  components.forEach((id, index) => commands.components.placeAt(id, { x: 100 + index * 300, y: 400 }));
  controller.dispose();
  return store.snapshot();
}

/** What there is to see, and why something cannot be shown. */
function look(controller: Controller): string {
  controller.refresh();
  const { scene } = controller;
  const painted = scene.getRenderTree().flatMap((node) => expandNode(node));
  const outline: unknown[] = [];
  const visit = (id: string) => {
    const { type, name, component, problem, children } = scene.getNode(id)!;
    outline.push([id, type, name, component, problem]);
    children.forEach(visit);
  };
  scene.topLevel().forEach(visit);
  return JSON.stringify([painted, outline]);
}

function act({ kind, a, b }: Operation, controller: Controller): void {
  controller.refresh();
  const { store, scene, commands } = controller;
  const { components, properties } = commands;
  const pick = <T>(items: readonly T[], at: number) => items[at % Math.max(1, items.length)];
  const mains = store.getNodeIds().filter((id) => store.typeOf(id) === 'COMPONENT').sort();
  const instances = store
    .getNodeIds()
    .filter((id) => store.typeOf(id) === 'INSTANCE' && scene.getNode(id)?.parentId === controller.pageId)
    .sort();
  const main = pick(mains, a);
  const instance = pick(instances, a);
  const layer = main && pick(store.getChildren(main), b);
  const inside = instance && pick(scene.childrenOf(instance), b);
  if (kind === 'undo') commands.undo();
  else if (kind === 'redo') commands.redo();
  else if (main && kind === 'fill-main') commands.edit([layer ?? main], () => ({ fills: fill(b) }));
  else if (layer && kind === 'rename-layer') commands.rename(layer, `Layer ${b % 3}`);
  else if (layer && kind === 'reorder-layers') commands.reparent([layer], main, 0);
  else if (layer && kind === 'delete-layer') commands.delete([layer]);
  else if (main && kind === 'add-layer') commands.create('ELLIPSE', { x: b, y: b, width: 30, height: 30 }, main);
  else if (main && kind === 'resize-main') commands.setSize([main], { width: 100 + b * 10 });
  else if (instance && main && kind === 'nest') commands.reparent([instance], main);
  else if (main && kind === 'swap-nested') {
    const nested = store.getChildren(main).filter((id) => store.typeOf(id) === 'INSTANCE');
    components.swap(nested, pick(mains, b)!);
  } else if (inside && kind === 'fill-inner') commands.edit([inside], () => ({ fills: fill(b + 3) }));
  else if (inside && kind === 'type-inner' && scene.getNode(inside)!.type === 'TEXT')
    commands.typeText(inside, 0, 1, `${b}`);
  else if (inside && kind === 'hide-inner') commands.toggleVisible([inside]);
  else if (instance && kind === 'resize-instance') commands.setSize([instance], { width: 80 + b * 10 });
  else if (instance && main && kind === 'swap') components.swap([instance], pick(mains, b)!);
  else if (instance && kind === 'reset') components.reset([instance]);
  else if (instance && kind === 'detach') components.detach([instance]);
  else if (main && kind === 'delete-main') commands.delete([main]);
  else if (instance && kind === 'restore') components.restore(scene.getNode(instance)!.component!, instance);
  else if (instance && kind === 'duplicate') {
    controller.selection.set([instance]);
    commands.duplicate();
  } else if (instance && kind === 'delete-instance') commands.delete([instance]);
  else if (kind === 'combine') properties.combine([...new Set([pick(mains, a)!, pick(mains, b)!])]);
  else if (main && kind === 'add-variant') properties.addVariant(main);
  else if (layer && kind === 'follow')
    properties.follow(layer, scene.getNode(layer)?.type === 'TEXT' ? 'TEXT' : 'BOOLEAN');
  else if (main && kind === 'leave-set' && scene.getNode(main))
    commands.reparent([main], controller.pageId!);
  else if (main && kind === 'delete-property') {
    const set = properties.setOf(main) ?? main;
    const property = pick(properties.of(main), b);
    if (property && scene.getNode(set)) properties.deleteProperty(set, property.id);
  } else if (instance && kind === 'choose') {
    const property = pick(properties.of(scene.getNode(instance)!.component!), b);
    if (!property) return;
    const values = properties.valuesFor(instance, property.id);
    const value = {
      ...{ VARIANT: pick(values, a) ?? '', BOOLEAN: b % 2 === 0 },
      ...{ TEXT: `Text ${b}`, INSTANCE_SWAP: main! },
    };
    properties.choose([instance], property.id, value[property.type]);
  }
}

describe('two people working with components', () => {
  const beginning = start();

  it('see the same in the end, and the same as somebody who opens the file later', async () => {
    await fc.assert(
      fc.asyncProperty(operations, async (steps) => {
        // Documents live outside of the memory that JavaScript cleans up, which needs a moment.
        await new Promise((resolve) => setTimeout(resolve));
        const stores = [1, 2].map((peer) => {
          const store = new DocumentStore(peer);
          store.importRemote(beginning);
          return store;
        });
        const people = stores.map(open);
        const sync = () => {
          const updates = stores.map((store) => store.exportUpdates());
          stores.forEach((store, index) => store.importRemote(updates[1 - index]!));
        };
        for (const step of steps) {
          if (step.kind === 'sync') sync();
          else act(step, people[step.peer]!);
        }
        sync();
        const late = new DocumentStore(3);
        late.importRemote(stores[0]!.snapshot());
        const [first, second, third] = [...people, open(late)].map(look);
        expect(second).toBe(first);
        expect(third).toBe(first);
        for (const person of people) person.dispose();
        for (const store of [...stores, late]) store.dispose();
      }),
      { numRuns: Number(process.env.FUZZ_RUNS ?? 150) },
    );
  }, 120_000);

  it('leaves an instance in its place when its component is resized and combined with another', () => {
    const store = new DocumentStore(1);
    store.importRemote(beginning);
    const person = open(store);
    const { commands, scene } = person;
    const find = (name: string, type: string) =>
      scene.topLevel().find((id) => scene.getNode(id)!.name === name && store.typeOf(id) === type)!;
    const [badge, panel] = ['Badge', 'Panel'].map((name) => find(name, 'COMPONENT'));
    const instance = find('Badge', 'INSTANCE');
    const place = () => scene.getNode(instance)!.bounds;
    const { x, y } = place();
    commands.setSize([badge!], { width: 100 });
    expect(place()).toMatchObject({ x, y, width: 100 });
    commands.properties.combine([badge!, panel!]);
    expect(place()).toMatchObject({ x, y, width: 100 });
    expect(look(open(store))).toBe(look(person));
  });

  it('see the same after both detached an instance and one of them took it back', () => {
    const stores = [1, 2].map((peer) => {
      const store = new DocumentStore(peer);
      store.importRemote(beginning);
      return store;
    });
    const people = stores.map(open);
    const sync = () => {
      const updates = stores.map((store) => store.exportUpdates());
      stores.forEach((store, index) => store.importRemote(updates[1 - index]!));
    };
    const { scene, commands } = people[0]!;
    const instance = scene.topLevel().find((id) => stores[0]!.typeOf(id) === 'INSTANCE')!;
    const { component } = scene.getNode(instance)!;
    for (const person of people) person.commands.components.detach([instance]);
    commands.undo();
    sync();
    people.forEach(look);
    commands.setSize([component!], { width: 100 });
    sync();
    const [first, second, third] = [...people, open(stores[0]!)].map(look);
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it('puts two components into each other at the same time without going round in circles', () => {
    const stores = [1, 2].map((peer) => {
      const store = new DocumentStore(peer);
      store.importRemote(beginning);
      return store;
    });
    const people = stores.map(open);
    const nameOf = (id: string) => people[0]!.scene.getNode(id)!.name;
    const top = people[0]!.scene.topLevel();
    const [button, badge] = ['Button', 'Badge'].map(
      (name) => top.find((id) => nameOf(id) === name && stores[0]!.typeOf(id) === 'COMPONENT')!,
    );
    for (const [index, [outer, inner]] of [[button, badge], [badge, button]].entries()) {
      const { commands, scene } = people[index]!;
      const instance = commands.components.placeAt(inner!, { x: 1500, y: 900 })!;
      commands.reparent([instance], outer!);
      expect(scene.getNode(instance)!.parentId).toBe(outer);
    }
    const updates = stores.map((store) => store.exportUpdates());
    stores.forEach((store, index) => store.importRemote(updates[1 - index]!));
    const looks = people.map(look);
    expect(looks[1]).toBe(looks[0]);
    expect(looks[0]).toContain('"cycle"');
    // One of them can take it out again.
    const [person] = people;
    const nested = stores[0]!.getChildren(button!).find((id) => stores[0]!.typeOf(id) === 'INSTANCE')!;
    expect(person!.scene.getNode(joinId(nested, ''))).toBeDefined();
    person!.commands.delete([nested]);
    expect(look(person!)).not.toContain('"cycle"');
  });
});
