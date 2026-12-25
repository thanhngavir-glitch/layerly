import { describe, expect, it } from 'vitest';
import { nodeTreeSchema } from './schema.js';
import { DocumentStore, ensureMergeableMap } from './store.js';

describe('DocumentStore', () => {
  it('reads paints that were stored without every field the same way with and without validation', () => {
    const store = new DocumentStore(1);
    const color = { r: 1, g: 0, b: 0, a: 1 };
    const id = store.createNode('RECTANGLE', undefined, {
      fills: [{ type: 'SOLID', color }],
      strokes: [{ paints: [{ type: 'SOLID', color }], weight: 3 }],
    });
    const { fills, strokes } = store.getNode(id, false)!.properties;
    expect(fills[0]).toMatchObject({ opacity: 1, visible: true, color });
    expect(strokes[0]).toMatchObject({ weight: 3, align: 'CENTER', cap: 'NONE' });
    expect({ fills, strokes }).toEqual({
      fills: store.getNode(id)!.properties.fills,
      strokes: store.getNode(id)!.properties.strokes,
    });
  });

  it('creates, moves, edits and snapshots nodes', () => {
    const store = new DocumentStore(1);
    let root = '';
    store.transact('insert', s => { root = s.createNode('FRAME', undefined, { name: 'Root' }); const child = s.createNode('RECTANGLE', root, { name: 'Child' }); s.setProperty(child, 'x' as never, 2); });
    expect(store.getNode(root)?.properties.name).toBe('Root');
    expect(store.toJSON().nodes).toHaveLength(2);
    const snapshot = store.snapshot();
    const copy = new DocumentStore(2); copy.importRemote(snapshot);
    expect(copy.toJSON().nodes.map((n: any) => n.properties.name)).toContain('Child');
  });
  it('creates a layer with everything inside it, in the same order', () => {
    const store = new DocumentStore(1);
    const layer = (name: string) => ({ type: 'RECTANGLE' as const, properties: { name } });
    const group = { type: 'GROUP' as const, properties: { name: 'Group' }, children: [layer('A'), layer('B')] };
    const root = store.createTree({ type: 'FRAME', properties: { name: 'Root' }, children: [layer('C'), group] });
    const childrenOf = (parent: string) =>
      store.toJSON().nodes.filter(({ parentId }) => parentId === parent);
    expect(childrenOf(root).map(({ properties }) => properties.name)).toEqual(['C', 'Group']);
    const inside = childrenOf(childrenOf(root)[1]!.id);
    expect(inside.map(({ properties }) => properties.name)).toEqual(['A', 'B']);
  });

  it('knows what may be made into layers', () => {
    const page = { type: 'PAGE', properties: {} };
    expect(nodeTreeSchema.safeParse({ type: 'FRAME', properties: {} }).success).toBe(true);
    expect(nodeTreeSchema.safeParse(page).success).toBe(false);
    expect(nodeTreeSchema.safeParse({ type: 'FRAME', properties: {}, children: [page] }).success).toBe(false);
  });

  it('undoes a grouped drag in one step', () => {
    const store = new DocumentStore(3); let id = '';
    store.transact('create', s => { id = s.createNode('RECTANGLE', undefined, { bounds: { x: 0, y: 0, width: 10, height: 10 } }); });
    store.groupStart(); for (let i=1;i<=60;i++) store.transact('drag', s => s.setProperty(id, 'bounds', { x:i,y:0,width:10,height:10 })); store.groupEnd();
    store.undoLocal(); expect((store.getProperty(id, 'bounds') as any).x).toBe(0);
  });

  it('loads a snapshot through the fast path and preserves the document', () => {
    const source = new DocumentStore(4);
    let root = '';
    source.transact('seed', current => {
      root = current.createNode('FRAME', undefined, { name: 'Snapshot root' });
      current.createNode('RECTANGLE', root, { name: 'Snapshot child' });
    });
    const snapshot = source.snapshot();
    const imported = new DocumentStore(5);
    imported.importRemote(snapshot);
    const loaded = DocumentStore.fromSnapshot(snapshot, 6);
    const resetEvents: string[] = [];
    loaded.onChange(event => resetEvents.push(`${event.nodeId}:${event.key}`));
    expect(loaded.toJSON()).toEqual(imported.toJSON());
    expect(resetEvents).toEqual(['*:reset']);
    source.dispose();
    imported.dispose();
    loaded.dispose();
  });
});

it('undoes only the local peer change after a remote edit', () => {
  const a = new DocumentStore(11); let id = '';
  a.transact('create', s => { id = s.createNode('RECTANGLE', undefined, { name: 'initial' }); });
  const b = new DocumentStore(22); b.importRemote(a.snapshot());
  a.transact('A', s => s.setProperty(id, 'name', 'from-a'));
  b.importRemote(a.exportUpdates());
  b.transact('B', s => s.setProperty(id, 'opacity', 0.4));
  a.importRemote(b.exportUpdates());
  a.undoLocal();
  expect(a.getProperty(id, 'name')).toBe('initial');
  expect(a.getProperty(id, 'opacity')).toBe(0.4);
});

it('emits the changed node and key for local and remote map updates', () => {
  const a = new DocumentStore(31);
  let id = '';
  a.transact('create', store => { id = store.createNode('RECTANGLE'); });
  const local: string[] = [];
  const remote: string[] = [];
  a.onChange(event => local.push(`${event.nodeId}:${event.key}`));
  a.transact('edit', store => store.setProperty(id, 'fills', [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }]));
  expect(local).toContain(`${id}:fills`);

  const b = new DocumentStore(32);
  b.importRemote(a.snapshot());
  b.onChange(event => remote.push(`${event.nodeId}:${event.key}`));
  a.transact('remote-edit', store => store.setProperty(id, 'fills', [{ type: 'SOLID', color: { r: 0, g: 1, b: 0, a: 1 } }]));
  b.importRemote(a.exportUpdates(b.version()));
  expect(remote).toContain(`${id}:fills`);
});

it('merges concurrent mergeable overrides without losing either key', () => {
  const seed = new DocumentStore(41);
  let id = '';
  seed.transact('create', store => { id = store.createNode('INSTANCE'); });
  const a = new DocumentStore(42);
  const b = new DocumentStore(43);
  a.importRemote(seed.snapshot());
  b.importRemote(seed.snapshot());
  a.transact('A', store => ensureMergeableMap(store.tree.getNodeByID(id as never)!.data, 'overrides').set('fill', 'red'));
  b.transact('B', store => ensureMergeableMap(store.tree.getNodeByID(id as never)!.data, 'overrides').set('stroke', 'blue'));
  a.importRemote(b.exportUpdates(a.version()));
  b.importRemote(a.exportUpdates(b.version()));
  expect(a.getNode(id)?.properties.overrides).toMatchObject({ fill: 'red', stroke: 'blue' });
  expect(b.getNode(id)?.properties.overrides).toMatchObject({ fill: 'red', stroke: 'blue' });
});

it('merges concurrent text inserts and preserves style marks', () => {
  const seed = new DocumentStore(51);
  let id = '';
  seed.transact('create', store => { id = store.createNode('TEXT'); });
  const a = new DocumentStore(52);
  const b = new DocumentStore(53);
  a.importRemote(seed.snapshot());
  b.importRemote(seed.snapshot());
  a.transact('A', store => store.insertText(id, 0, 'A', { bold: true }));
  b.transact('B', store => store.insertText(id, 0, 'B', { italic: true }));
  a.importRemote(b.exportUpdates(a.version()));
  b.importRemote(a.exportUpdates(b.version()));
  expect(a.getText(id).toString()).toMatch(/A/);
  expect(a.getText(id).toString()).toMatch(/B/);
  expect(a.getText(id).toDelta().some((delta: any) => delta.attributes?.bold === true)).toBe(true);
  expect(a.getText(id).toDelta().some((delta: any) => delta.attributes?.italic === true)).toBe(true);
});

it('restores the local peer selection when undoing', () => {
  const store = new DocumentStore(61);
  let x = '';
  let y = '';
  store.transact('create', current => { x = current.createNode('RECTANGLE'); y = current.createNode('RECTANGLE'); });
  store.setSelection(store.peerId, { nodeIds: [x], anchor: x });
  store.transact('edit', current => current.setProperty(x, 'name', 'changed'));
  store.setSelection(store.peerId, { nodeIds: [y], anchor: y });
  store.undoLocal();
  expect(store.getSelection(store.peerId)?.nodeIds).toEqual([x]);
});

it('lists only top-level nodes as the children of the document', () => {
  const store = new DocumentStore(71);
  let page = '';
  let frame = '';
  store.transact('create', (current) => {
    page = current.createNode('PAGE');
    frame = current.createNode('FRAME', page);
    current.createNode('RECTANGLE', frame);
  });
  expect(store.getChildren()).toEqual([page]);
  expect(store.getChildren(page)).toEqual([frame]);
});

it('joins an existing document without writing anything of its own', () => {
  const replica = DocumentStore.replica();
  expect(replica.hasLocalChanges()).toBe(false);
  expect(replica.undoLocal()).toBe(false);
});

it('shares the colour profile with everyone who has the document', () => {
  const store = new DocumentStore(71);
  const other = DocumentStore.replica(72);
  const changed: string[] = [];
  other.onChange((event) => changed.push(event.key));
  store.setColorProfile('display-p3');
  other.importRemote(store.exportUpdates());
  expect(store.colorProfile).toBe('display-p3');
  expect(other.colorProfile).toBe('display-p3');
  expect(changed).toContain('colorProfile');
});

it('changes and forgets the entries of a map one by one', () => {
  const [mine, theirs] = [new DocumentStore(1), DocumentStore.replica(2)];
  let id = '';
  mine.transact('create', () => {
    id = mine.createNode('INSTANCE');
  });
  theirs.importRemote(mine.exportUpdates());
  mine.transact('edit', () => mine.setEntry(id, 'overrides', 'a:visible', false));
  theirs.transact('edit', () => theirs.setEntry(id, 'overrides', 'b:fills', [{ type: 'SOLID' }]));
  mine.importRemote(theirs.exportUpdates());
  expect(mine.getNode(id)!.properties.overrides).toEqual({ 'a:visible': false, 'b:fills': [{ type: 'SOLID' }] });
  mine.transact('edit', () => mine.setEntry(id, 'overrides', 'a:visible', undefined));
  expect(mine.getNode(id)!.properties.overrides).toEqual({ 'b:fills': [{ type: 'SOLID' }] });
  expect(mine.undoLocal()).toBe(true);
  expect(mine.getNode(id)!.properties.overrides).toHaveProperty(['a:visible'], false);
});

it('can still read layers after they were deleted, also from a stored file', () => {
  const store = new DocumentStore(1);
  const ids: string[] = [];
  store.transact('create', () => {
    ids.push(store.createNode('FRAME', undefined, { name: 'Frame' }));
    ids.push(store.createNode('TEXT', ids[0], { name: 'Text', characters: 'Play' }));
  });
  store.transact('delete', () => store.deleteNode(ids[0]!));
  for (const copy of [store, DocumentStore.fromSnapshot(store.snapshot(), 2)]) {
    expect(ids.map((id) => copy.getNode(id))).toEqual([undefined, undefined]);
    expect(ids.map((id) => copy.isDeleted(id))).toEqual([true, true]);
    expect(copy.getChildren(ids[0])).toEqual([ids[1]]);
    expect(copy.readNode(ids[1]!)).toMatchObject({ type: 'TEXT', properties: { characters: 'Play' } });
    expect(copy.typeOf(ids[0]!)).toBe('FRAME');
  }
  expect(store.isDeleted('9@9')).toBe(false);
  expect(store.readNode('9@9')).toBeUndefined();
});
