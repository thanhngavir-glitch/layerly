import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { DocumentStore, ensureMergeableMap } from './store.js';

type Operation = { kind: 'create' | 'edit' | 'reparent' | 'delete'; index: number };
const operationArbitrary = fc.record({
  kind: fc.constantFrom<Operation['kind']>('create', 'edit', 'reparent', 'delete'),
  index: fc.integer({ min: 0, max: 31 }),
});

function normalizedJson(store: DocumentStore): string {
  const document = store.toJSON();
  return JSON.stringify({ ...document, nodes: [...document.nodes].sort((a, b) => a.id.localeCompare(b.id)) });
}

describe('collaboration convergence', () => {
  it('converges five peers after randomized edits, reparenting and deletes', () => {
    fc.assert(
      fc.property(fc.array(operationArbitrary, { minLength: 8, maxLength: 24 }), (operations) => {
        const seed = new DocumentStore(100);
        let frameA = '';
        let frameB = '';
        let movable = '';
        seed.transact('seed', (store) => {
          store.createNode('PAGE', undefined, { name: 'Page' });
          frameA = store.createNode('FRAME', undefined, { name: 'A' });
          frameB = store.createNode('FRAME', undefined, { name: 'B' });
          movable = store.createNode('RECTANGLE', frameA, { name: 'movable' });
        });

        const start = seed.snapshot();
        const peers = [1, 2, 3, 4, 5].map((peerId) => {
          const store = new DocumentStore(peerId);
          store.importRemote(start);
          return store;
        });
        const localIds = peers.map(() => [] as string[]);

        for (const [step, operation] of operations.entries()) {
          const peerIndex = step % peers.length;
          const store = peers[peerIndex]!;
          const ids = localIds[peerIndex]!;
          store.transact(`peer-${peerIndex}`, (current) => {
            if (operation.kind === 'create') {
              ids.push(current.createNode('RECTANGLE', operation.index % 2 === 0 ? frameA : frameB, { name: `created-${step}` }));
            } else if (operation.kind === 'edit') {
              const id = ids[operation.index % ids.length] ?? movable;
              current.setProperty(id, 'name', `edit-${step}`);
            } else if (operation.kind === 'reparent') {
              current.moveNode(movable, operation.index % 2 === 0 ? frameA : frameB);
            } else if (ids.length > 0) {
              const id = ids.pop()!;
              current.deleteNode(id);
            }
          });
        }

        const order = peers.map((_, index) => index).sort((a, b) => (operations[a % operations.length]!.index % 7) - (operations[b % operations.length]!.index % 7));
        for (const source of order) {
          // Sending does not change the sender, so everyone gets the same bytes.
          const updates = peers[source]!.exportUpdates();
          for (const target of order) if (source !== target) peers[target]!.importRemote(updates);
        }

        const json = normalizedJson(peers[0]!);
        for (const peer of peers.slice(1)) expect(normalizedJson(peer)).toBe(json);
        for (const node of peers[0]!.toJSON().nodes) expect(node.parentId).not.toBe(node.id);
        // Documents live outside of the memory that JavaScript cleans up in time.
        for (const store of [seed, ...peers]) store.dispose();
      }),
      { numRuns: 200 },
    );
    // About 5 seconds on a laptop. The shared computers that check pull requests take over 30.
  }, 120_000);

  it('merges a late-created nested map', () => {
    const store = new DocumentStore(1);
    let id = '';
    store.transact('create', (current) => {
      id = current.createNode('INSTANCE');
    });
    const node = store.tree.getNodeByID(id as never)!;
    const map = ensureMergeableMap(node.data, 'overrides');
    map.set('fill', 'red');
    store.doc.commit();
    expect(store.getProperty(id, 'overrides')).toBeDefined();
  });

  it('keeps a forest when peers reparent across each other concurrently', () => {
    const seed = new DocumentStore(71);
    let aId = '';
    let bId = '';
    seed.transact('seed', store => { aId = store.createNode('FRAME'); bId = store.createNode('FRAME'); });
    const a = new DocumentStore(72);
    const b = new DocumentStore(73);
    a.importRemote(seed.snapshot());
    b.importRemote(seed.snapshot());
    a.transact('A', store => store.moveNode(aId, bId));
    b.transact('B', store => store.moveNode(bId, aId));
    a.importRemote(b.exportUpdates(a.version()));
    b.importRemote(a.exportUpdates(b.version()));
    for (const peer of [a, b]) {
      for (const id of peer.getNodeIds()) {
        const seen = new Set<string>();
        let cursor: string | null = id;
        while (cursor) {
          expect(seen.has(cursor)).toBe(false);
          seen.add(cursor);
          cursor = peer.parentOf(cursor);
        }
      }
    }
  });

  it('keeps a forest when a peer deletes a parent while another adds a child', () => {
    const seed = new DocumentStore(81);
    let parent = '';
    seed.transact('seed', store => { parent = store.createNode('FRAME'); });
    const a = new DocumentStore(82);
    const b = new DocumentStore(83);
    a.importRemote(seed.snapshot());
    b.importRemote(seed.snapshot());
    a.transact('delete-parent', store => store.deleteNode(parent));
    b.transact('add-child', store => store.createNode('RECTANGLE', parent));
    a.importRemote(b.exportUpdates(a.version()));
    b.importRemote(a.exportUpdates(b.version()));
    for (const peer of [a, b]) {
      for (const id of peer.getNodeIds()) {
        const seen = new Set<string>();
        let cursor: string | null = id;
        while (cursor) {
          expect(seen.has(cursor)).toBe(false);
          seen.add(cursor);
          cursor = peer.parentOf(cursor);
        }
      }
    }
  });
});
