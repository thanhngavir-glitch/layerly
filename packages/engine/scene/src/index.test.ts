import { describe, expect, it } from 'vitest';
import { DocumentStore } from '../../../../packages/document/src/store.js';
import { SceneGraph } from './index.js';

describe('scene graph', () => {
  it('resolves absolute transforms and creates paths for every drawable node', () => {
    const store = new DocumentStore(44);
    let root = '';
    store.transact('create', current => {
      root = current.createNode('FRAME', undefined, { bounds: { x: 10, y: 20, width: 100, height: 100 }, fills: [{ type: 'SOLID', color: { r: 0.2, g: 0.2, b: 0.2, a: 1 } }], clipContent: true });
      current.createNode('RECTANGLE', root, { bounds: { x: 5, y: 6, width: 20, height: 30 }, cornerRadius: 4, strokes: [{ paints: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }], weight: 2 }] });
      current.createNode('ELLIPSE', root);
      current.createNode('POLYGON', root, { sides: 6 });
      current.createNode('STAR', root, { sides: 5 });
      current.createNode('LINE', root);
      current.createNode('VECTOR', root, { path: { windingRule: 'NONZERO', commands: [{ command: 'M', values: [0, 0] }, { command: 'L', values: [10, 10] }] } });
    });
    const graph = new SceneGraph(store);
    const diff = graph.rebuild();
    const frame = diff.upsert.find(node => node.id === root)!;
    expect(frame.scopes).toEqual([]);
    expect(diff.upsert.filter(node => node.path).length).toBe(7);
    const rectangle = diff.upsert.find(node => node.id !== root && node.bounds.x === 15)!;
    expect(rectangle.path?.commands.some(command => command.command === 'C')).toBe(true);
    expect(rectangle.scopes).toMatchObject([{ kind: 'clip', transform: [1, 0, 0, 1, 10, 20] }]);
  });

  it('invalidates only a dirty node and its descendants', () => {
    const store = new DocumentStore(45);
    let root = '';
    let target = '';
    let grandchild = '';
    store.transact('create', current => {
      root = current.createNode('FRAME');
      target = current.createNode('FRAME', root);
      grandchild = current.createNode('RECTANGLE', target);
      for (let index = 0; index < 9_997; index += 1) current.createNode('RECTANGLE', root);
    });
    const graph = new SceneGraph(store);
    expect(graph.rebuild().upsert).toHaveLength(10_000);
    store.transact('edit-fill', current => current.setProperty(target, 'fills', [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }]));
    expect(graph.rebuild().upsert.map(node => node.id)).toEqual([target]);
    store.transact('edit-transform', current => current.setProperty(target, 'bounds', { x: 5, y: 5, width: 100, height: 100 }));
    expect(graph.rebuild().upsert.map(node => node.id).sort()).toEqual([target, grandchild].sort());
    store.transact('edit-name', current => current.setProperty(grandchild, 'name', 'only-child'));
    expect(graph.rebuild().upsert.map(node => node.id)).toEqual([grandchild]);
    // Creating this many layers takes a few seconds while other suites keep the computer busy.
  }, 20_000);

  it('rebuilds once after a snapshot reset event', () => {
    const source = new DocumentStore(46);
    source.transact('seed', current => current.createNode('FRAME', undefined, { name: 'Loaded frame' }));
    const snapshot = source.snapshot();
    source.dispose();
    const loaded = DocumentStore.fromSnapshot(snapshot, 47);
    const graph = new SceneGraph(loaded);
    const diff = graph.rebuild();
    expect(diff.upsert).toHaveLength(1);
    expect(diff.upsert[0]?.path).toBeDefined();
    graph.dispose();
    loaded.dispose();
  });
});
