import { expect, it } from 'vitest';
import { DocumentStore } from '@design-studio/document';
import { NodeMemory } from './node-memory.js';
import { planSave } from './plan.js';
import { group, layer, openDesign, text } from './test-design.js';

it('finds the same changes as reading everything again', async () => {
  const { store, baseline, frame, nodeOf } = openDesign([
    group(1, [layer(2), group(3, [layer(4), text(5, 'Hi')])]),
    layer(6, 20),
  ]);
  const memory = new NodeMemory(store);
  const other = DocumentStore.fromSnapshot(store.snapshot());
  const bounds = { x: 3, y: 4, width: 10, height: 10 };
  const changes: (() => void)[] = [
    () => store.setProperty(nodeOf(2), 'name', 'Sky'),
    () => store.setProperty(nodeOf(1), 'bounds', { ...bounds, x: 9 }),
    () => store.moveNode(nodeOf(4), frame, 0),
    () => store.deleteNode(nodeOf(1)),
    () => void store.undo.undo(),
    () => void store.undo.undo(),
    () => void store.undo.redo(),
    () => {
      const added = store.createNode('TEXT', nodeOf(3), { name: 'New', characters: 'One', bounds });
      store.insertText(added, 3, ' two');
    },
    () => {
      other.setProperty(nodeOf(6), 'opacity', 0.5);
      other.deleteNode(nodeOf(3));
      other.doc.commit();
      store.importRemote(other.exportUpdates());
    },
  ];
  const seen = new Set<string>();
  for (const change of changes) {
    change();
    store.doc.commit();
    await Promise.resolve();
    const plan = planSave(memory, baseline);
    expect(plan).toEqual(planSave(store, baseline));
    seen.add(JSON.stringify(plan.steps));
  }
  // Undoing and redoing leads back to what was there before.
  expect(seen.size).toBe(6);
  memory.dispose();
});

it('sees what is typed and styled in a text that it has read', async () => {
  const { store, frame } = openDesign([layer(1)]);
  const id = store.createNode('TEXT', frame, { name: 'New', characters: 'One' });
  store.doc.commit();
  await Promise.resolve();
  const memory = new NodeMemory(store);
  const color = { r: 1, g: 0, b: 0, a: 1 };
  const changes = [
    () => store.insertText(id, 3, ' two'),
    () => store.replaceText(id, 0, 3, 'Four'),
    () => store.styleText(id, 0, 4, { fontSize: 30 }),
    () => store.styleText(id, 0, 2, { fills: [{ type: 'SOLID', color }] }),
    () => void store.undo.undo(),
  ];
  for (const change of changes) {
    const before = memory.getNode(id)!.properties;
    change();
    store.doc.commit();
    await Promise.resolve();
    const now = memory.getNode(id)!.properties;
    expect(now).not.toEqual(before);
    expect(now).toEqual(store.getNode(id, false)!.properties);
  }
});

it('reads a layer again only after it changed', async () => {
  const { store, nodeOf } = openDesign([layer(1), layer(2)]);
  const memory = new NodeMemory(store);
  const [first, second] = [1, 2].map((id) => memory.getNode(nodeOf(id)));
  store.setProperty(nodeOf(2), 'name', 'Sky');
  store.doc.commit();
  await Promise.resolve();
  expect(memory.getNode(nodeOf(1))).toBe(first);
  expect(memory.getNode(nodeOf(2))).not.toBe(second);
  expect(memory.getNode(nodeOf(2))!.properties.name).toBe('Sky');
});
