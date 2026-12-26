import { describe, expect, it } from 'vitest';
import {
  defaultNodeProperties,
  nodePropertiesSchema,
  type DocumentStore,
  type NodeProperties,
} from '@design-studio/document';
import type { Baseline } from './baseline.js';
import { applyDraft, type DraftNode } from './draft.js';
import { planSave, type Plan } from './plan.js';
import { settle } from './settle.js';
import { draftOf, duplicate, group, HASH, layer, openDesign, text } from './test-design.js';

const move = (store: DocumentStore, id: string, dx: number, dy = 0) => {
  const { bounds } = store.getNode(id)!.properties;
  store.setProperty(id, 'bounds', { ...bounds, x: bounds.x + dx, y: bounds.y + dy });
};
const setBounds = (store: DocumentStore, id: string, change: Partial<NodeProperties['bounds']>) =>
  store.setProperty(id, 'bounds', { ...store.getNode(id)!.properties.bounds, ...change });
const words = (store: DocumentStore, id: string, key: number, next: string) => {
  const link = store.getNode(id)!.properties.psdLayer!;
  store.setProperty(id, 'psdLayer', { ...link, texts: { ...link.texts, [key]: next } });
};
const next = 'b'.repeat(64);
/** What the server does after it carried out a plan, with numbers from 100 for new layers. */
function save(store: DocumentStore, baseline: Baseline): { plan: Plan; baseline: Baseline } {
  const plan = planSave(store, baseline);
  const numbers = new Map<string, number>();
  const numberOf = (ref: number | string) => {
    if (typeof ref === 'number') return ref;
    if (!numbers.has(ref)) numbers.set(ref, 100 + numbers.size);
    return numbers.get(ref)!;
  };
  const lists = new Map<number | null, number[]>([[null, []]]);
  for (const { parent, refs } of plan.layers) {
    const at = parent === null ? null : numberOf(parent);
    lists.set(at, [...(lists.get(at) ?? []), ...refs.map(numberOf)]);
  }
  const siblings = [...lists].map(([parent, ids]) => ({ parent, ids, clipped: [] }));
  return { plan, baseline: settle(store, baseline, plan, { hash: next, numberOf, siblings }) };
}
const isClean = (store: DocumentStore, baseline: Baseline) => {
  const plan = planSave(store, baseline);
  expect(plan).toMatchObject({ steps: [], notices: [], refusals: [], changes: 0 });
};

describe('what a save has to do', () => {
  it('is nothing for a design that was just made', () => {
    const { store, baseline } = openDesign([layer(1), group(2, [layer(3, 20), text(4, 'Hi')])]);
    isClean(store, baseline);
  });

  it('turns settings into steps and knows them afterwards', () => {
    const { store, baseline, nodeOf } = openDesign([
      layer(1, 0, { baked: 0.5 }),
      group(2, [layer(3)]),
    ]);
    store.setProperty(nodeOf(1), 'name', 'Sky');
    store.setProperty(nodeOf(1), 'opacity', 0.5);
    store.setProperty(nodeOf(1), 'locked', true);
    store.setProperty(nodeOf(2), 'visible', false);
    const { plan, baseline: after } = save(store, baseline);
    expect(plan.steps).toEqual([
      { type: 'rename', id: 1, name: 'Sky' },
      { type: 'lock', id: 1, locked: true },
      { type: 'opacity', id: 1, opacity: 0.25 },
      { type: 'show', id: 2, visible: false },
    ]);
    expect(plan.changes).toBe(2);
    isClean(store, after);
    store.setProperty(nodeOf(1), 'opacity', 1);
    expect(planSave(store, after).steps).toEqual([{ type: 'opacity', id: 1, opacity: 0.5 }]);
  });

  it('moves a group as a whole and single layers on their own', () => {
    const { store, baseline, nodeOf } = openDesign([
      group(1, [layer(2), group(3, [layer(4, 30)])]),
    ]);
    move(store, nodeOf(1), 5, 7);
    expect(planSave(store, baseline).steps).toEqual([{ type: 'move', id: 1, dx: 5, dy: 7 }]);
    move(store, nodeOf(4), 1);
    expect(planSave(store, baseline).steps).toEqual([
      { type: 'move', id: 2, dx: 5, dy: 7 },
      { type: 'move', id: 3, dx: 6, dy: 7 },
    ]);
    isClean(store, save(store, baseline).baseline);
  });

  it('says so when a layer has to move to a whole pixel', () => {
    const { store, baseline, nodeOf } = openDesign([layer(1)]);
    move(store, nodeOf(1), 2.4);
    const { plan, baseline: after } = save(store, baseline);
    expect(plan.steps).toEqual([{ type: 'move', id: 1, dx: 2, dy: 0 }]);
    expect(plan.notices).toEqual([{ kind: 'pixels', layer: 'Layer 1' }]);
    isClean(store, after);
  });

  it('resizes and turns what can be, and refuses the rest', () => {
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi'), layer(2, 20)]);
    setBounds(store, nodeOf(1), { width: 20, height: 20 });
    expect(planSave(store, baseline).steps).toEqual([
      { type: 'transform', id: 1, matrix: [2, 0, 0, 2, 0, 0] },
    ]);
    isClean(store, save(store, baseline).baseline);
    setBounds(store, nodeOf(2), { width: 20 });
    expect(planSave(store, baseline).refusals).toEqual([
      {
        layer: 'Layer 2',
        text: 'It can only be moved here. Only texts and smart objects can be resized.',
      },
    ]);
  });

  it('changes the order with as few steps as possible', () => {
    const { store, baseline, frame, nodeOf } = openDesign([layer(1), layer(2), layer(3), layer(4)]);
    store.moveNode(nodeOf(1), frame, 2);
    expect(planSave(store, baseline).steps).toEqual([
      { type: 'place', id: 1, parent: null, above: 3 },
    ]);
    isClean(store, save(store, baseline).baseline);
  });

  it('takes layers in and out of groups, also of those that go away', () => {
    const nodes = [group(1, [layer(2), layer(3)], { leftOut: 1 }), group(4, [layer(5)])];
    const { store, baseline, frame, nodeOf } = openDesign(nodes);
    store.moveNode(nodeOf(2), nodeOf(4), 1);
    store.moveNode(nodeOf(3), frame, 0);
    store.deleteNode(nodeOf(1));
    const { plan } = save(store, baseline);
    expect(plan.steps).toEqual([
      { type: 'place', id: 3, parent: null, above: null },
      { type: 'place', id: 2, parent: 4, above: 5 },
      { type: 'delete', id: 1 },
    ]);
    expect(plan.notices).toEqual([{ kind: 'left-out', layer: 'Layer 1' }]);
  });

  it('deletes only the outermost layer, and nothing while there are layer comps', () => {
    const nodes = [group(1, [layer(2), layer(3)]), layer(4)];
    const { store, baseline, nodeOf } = openDesign(nodes);
    store.deleteNode(nodeOf(1));
    expect(planSave(store, baseline).steps).toEqual([{ type: 'delete', id: 1 }]);
    expect(planSave(store, { ...baseline, hasComps: true }).refusals).toMatchObject([
      { layer: 'Layer 1' },
    ]);
  });

  it('keeps the background at the back', () => {
    const { store, baseline, frame, nodeOf } = openDesign([layer(1), layer(2)], { background: 1 });
    store.moveNode(nodeOf(2), frame, 0);
    expect(planSave(store, baseline).refusals).toMatchObject([{ layer: 'Layer 2' }]);
  });

  it('refuses what a PSD cannot have at all', () => {
    const { store, baseline, page, frame, nodeOf } = openDesign([layer(1), layer(2)]);
    const other = store.createNode('FRAME', frame, { name: 'Card' });
    store.moveNode(nodeOf(1), other);
    store.moveNode(nodeOf(2), page);
    const { refusals, steps } = planSave(store, baseline);
    expect(refusals.map((each) => each.layer)).toEqual(['Layer 1', 'Layer 2']);
    expect(steps).toEqual([]);
    setBounds(store, frame, { width: 200 });
    expect(planSave(store, baseline).refusals[0]!.text).toContain('100 × 80');
    store.deleteNode(frame);
    expect(planSave(store, baseline).refusals).toHaveLength(1);
  });

  it('tells apart layers that are mixed with others between them', () => {
    const mixed = layer(1, 0, { kind: 'merged', members: [1, 3], shown: [1, 3] });
    const siblings = [{ parent: null, ids: [1, 2, 3], clipped: [] }];
    const { store, baseline, frame, nodeOf } = openDesign([layer(2, 50), mixed], { siblings });
    store.moveNode(nodeOf(2), frame, 1);
    const moved = planSave(store, baseline);
    expect(moved.refusals).toEqual([]);
    expect(moved.steps).toHaveLength(1);
    move(store, nodeOf(1), 3);
    expect(planSave(store, baseline).steps.filter(({ type }) => type === 'move')).toEqual([
      { type: 'move', id: 1, dx: 3, dy: 0 },
      { type: 'move', id: 3, dx: 3, dy: 0 },
    ]);
  });

  it('warns when a layer that is cut to another one is switched on', () => {
    const siblings = [{ parent: null, ids: [1, 2], clipped: [2] }];
    const nodes = [layer(1), layer(2, 0, { visible: false })];
    const { store, baseline, nodeOf } = openDesign(nodes, { siblings });
    store.setProperty(nodeOf(2), 'visible', true);
    expect(planSave(store, baseline).notices).toEqual([{ kind: 'clipped', layer: 'Layer 2' }]);
  });
});

describe('texts', () => {
  it('are changed as texts, wherever they are', () => {
    const inside = [{ id: 3, key: '3', name: 'Price', text: '5', fonts: [] }];
    const merged = layer(2, 30, { kind: 'merged', members: [2, 3], shown: [2], texts: inside });
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi'), merged]);
    words(store, nodeOf(1), 1, 'Hello');
    words(store, nodeOf(2), 3, '6');
    const { plan, baseline: after } = save(store, baseline);
    expect(plan.steps).toEqual([
      { type: 'text', id: 1, text: 'Hello' },
      { type: 'text', id: 3, text: '6' },
    ]);
    isClean(store, after);
  });

  it('say why they cannot be changed', () => {
    const texts = [{ id: 1, key: '1', name: 'Hi', text: 'Hi', fonts: [], reason: 'It is warped.' }];
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi', { texts })]);
    words(store, nodeOf(1), 1, 'Hello');
    const { refusals, steps } = planSave(store, baseline);
    expect(steps).toEqual([]);
    expect(refusals[0]!.text).toBe('The words of “Hi” cannot be changed. It is warped.');
  });

  it('get their new picture in the right place, also after an undo over a save', () => {
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi')]);
    const id = nodeOf(1);
    const before = store.getNode(id)!.properties;
    const box = { x: -5, y: 0, width: 30, height: 10 };
    const link = { id: 1, from: HASH.slice(0, 16), box, texts: { 1: 'Hello' } };
    store.setProperty(id, 'psdLayer', link);
    store.setProperty(id, 'bounds', { ...box, x: 15 });
    store.setProperty(id, 'fills', [{ ...before.fills[0]!, imageHash: 'new' }]);
    const { plan, baseline: after } = save(store, baseline);
    expect(plan.steps).toEqual([
      { type: 'text', id: 1, text: 'Hello' },
      { type: 'move', id: 1, dx: 20, dy: 0 },
    ]);
    isClean(store, after);
    for (const key of ['psdLayer', 'bounds', 'fills'] as const)
      store.setProperty(id, key, before[key]);
    expect(planSave(store, after).steps).toEqual([
      { type: 'text', id: 1, text: 'Hi' },
      { type: 'move', id: 1, dx: -20, dy: 0 },
    ]);
  });

  it('typed in the design file are texts in the PSD, unless Photoshop cannot show them', () => {
    const { store, baseline, frame } = openDesign([layer(1)]);
    const black = { type: 'SOLID' as const, color: { r: 0, g: 0, b: 0, a: 1 } };
    const typed = {
      name: 'New',
      characters: 'New',
      fills: [black],
      bounds: { x: 0, y: 0, width: 40, height: 20 },
    };
    const plain = store.createNode('TEXT', frame, typed);
    const underlined = {
      ...defaultNodeProperties().textStyle,
      textDecoration: 'UNDERLINE' as const,
    };
    store.createNode('TEXT', frame, { ...typed, name: 'Line', textStyle: underlined });
    store.createNode('TEXT', frame, { ...typed, characters: ' ' });
    const { plan, baseline: after } = save(store, baseline);
    expect(plan.steps).toMatchObject([
      { type: 'add', node: plain, as: 'text', parent: null, above: 1 },
      { type: 'add', as: 'picture', above: plain },
    ]);
    expect(plan.notices).toMatchObject([{ kind: 'text-picture', layer: 'Line' }]);
    isClean(store, after);
  });
});

describe('new layers', () => {
  const picture = (name: string) => ({
    name,
    bounds: { x: 1, y: 2, width: 30, height: 40 },
    fills: [{ type: 'IMAGE' as const, imageHash: 'photo', scaleMode: 'FILL' as const }],
  });

  it('are added where they are, with a list of those that become pictures', () => {
    const { store, baseline, frame, nodeOf } = openDesign([group(1, [layer(2)]), layer(3)]);
    const photo = store.createNode('RECTANGLE', nodeOf(1), picture('Photo'));
    const oval = store.createNode('ELLIPSE', frame, { name: 'Oval', visible: false, opacity: 0.5 });
    const { plan, baseline: after } = save(store, baseline);
    expect(plan.steps).toEqual([
      { type: 'add', node: oval, name: 'Oval', as: 'picture', parent: null, above: 3 },
      { type: 'add', node: photo, name: 'Photo', as: 'picture', parent: 1, above: 2 },
      { type: 'show', id: oval, visible: false },
      { type: 'opacity', id: oval, opacity: 0.5 },
    ]);
    expect(plan.notices).toEqual([{ kind: 'picture', layer: 'Oval' }]);
    isClean(store, after);
    const { id } = after.entries.find((entry) => entry.node === photo)!;
    move(store, photo, 4);
    expect(planSave(store, after).steps).toEqual([{ type: 'move', id, dx: 4, dy: 0 }]);
    setBounds(store, photo, { width: 60 });
    expect(planSave(store, after).steps).toEqual([
      { type: 'add', node: photo, name: 'Photo', as: 'picture', parent: 1, above: id },
      { type: 'delete', id },
    ]);
  });

  it('can be copies of layers of the PSD, which stay what they are', () => {
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi')]);
    const copy = duplicate(store, nodeOf(1), { bounds: { x: 30, y: 0, width: 10, height: 10 } });
    words(store, copy, 1, 'Bye');
    const { plan, baseline: after } = save(store, baseline);
    const ref = `${copy}#1`;
    expect(plan.steps).toEqual([
      { type: 'copy', node: copy, source: 1, withClipped: false, parent: null, above: 1 },
      { type: 'text', id: ref, text: 'Bye' },
      { type: 'move', id: ref, dx: 30, dy: 0 },
    ]);
    isClean(store, after);
    words(store, copy, 1, 'See you');
    store.setProperty(nodeOf(1), 'name', 'Original');
    expect(planSave(store, after).steps).toEqual([
      { type: 'rename', id: 1, name: 'Original' },
      { type: 'text', id: 100, text: 'See you' },
    ]);
  });

  it('take the place of a layer that was cut out before', () => {
    const { store, baseline, nodeOf } = openDesign([layer(1), layer(2)]);
    duplicate(store, nodeOf(1), { name: 'Pasted' });
    store.deleteNode(nodeOf(1));
    expect(planSave(store, baseline).steps).toEqual([
      { type: 'place', id: 1, parent: null, above: 2 },
      { type: 'rename', id: 1, name: 'Pasted' },
    ]);
  });

  it('can be groups', () => {
    const { store, baseline, frame, nodeOf } = openDesign([layer(1), layer(2)]);
    const made = store.createNode('GROUP', frame, {
      name: 'Both',
      bounds: { x: 0, y: 0, width: 10, height: 10 },
    });
    store.moveNode(nodeOf(1), made);
    store.moveNode(nodeOf(2), made);
    const { plan, baseline: after } = save(store, baseline);
    expect(plan.steps).toEqual([
      { type: 'group', node: made, name: 'Both', parent: null, above: null },
      { type: 'place', id: 1, parent: made, above: null },
      { type: 'place', id: 2, parent: made, above: 1 },
    ]);
    isClean(store, after);
  });

  it('replace a layer whose look was changed, unless it is a text', () => {
    const { store, baseline, nodeOf } = openDesign([layer(1), text(2, 'Hi')]);
    const effects = [{ type: 'DROP_SHADOW', radius: 4 }];
    store.setProperty(nodeOf(1), 'effects', effects);
    const { plan } = save(store, baseline);
    expect(plan.steps).toMatchObject([
      { type: 'add', as: 'picture', above: 1 },
      { type: 'delete', id: 1 },
    ]);
    expect(plan.notices).toEqual([{ kind: 'flattened', layer: 'Layer 1' }]);
    store.setProperty(nodeOf(2), 'effects', effects);
    expect(planSave(store, baseline).refusals).toMatchObject([{ layer: 'Hi' }]);
  });
});

describe('any property', () => {
  /** Something else than what the layer has, for every property that the document knows. */
  const OTHER: Record<string, unknown> = {
    ...{ name: 'Else', visible: false, locked: true, opacity: 0.3, blendMode: 'MULTIPLY' },
    bounds: { x: 9, y: 9, width: 10, height: 10 },
    transform: { matrix: [-1, 0, 0, 1, 0, 0], rotation: 0, x: 0, y: 0 },
    ...{ fills: [], strokes: [{ weight: 2 }], effects: [{ type: 'NOISE' }] },
    ...{ cornerRadius: 3, cornerRadii: [1, 2, 3, 4], clipContent: true, path: { commands: [] } },
    ...{ vectorNetwork: { vertices: [] }, points: [{ x: 1, y: 1 }], sides: 7, strokeCap: 'ROUND' },
    ...{
      innerRadiusRatio: 0.1,
      characters: 'x',
      textAutoResize: 'HEIGHT',
      layout: { mode: 'GRID' },
    },
    ...{ styledRanges: [], textStyle: { fontSize: 3 }, componentKey: 'k', componentRef: 'r' },
    ...{ componentProperties: { a: {} }, overrides: { a: 1 }, variantProperties: { a: 'b' } },
    ...{ removedFrom: 'x', booleanOperation: 'UNION', maskType: 'ALPHA', imageHash: 'h' },
    ...{ videoHash: 'v', variableBindings: { a: 'b' }, stickyColor: { r: 0, g: 0, b: 0, a: 1 } },
    psdLayer: { id: 5, from: 'x', box: { x: 0, y: 0, width: 1, height: 1 } },
  };
  /** Nobody can see these, so there is nothing to save. */
  const WITHOUT_MEANING = [
    ...['constraints', 'lockAspectRatio', 'exportSettings', 'reactions', 'annotations'],
    ...['layoutAlign', 'layoutGrow', 'layoutPositioning', 'hyperlink', 'propertyReferences'],
    // These are written together with the characters, and there are none.
    'styledRanges',
  ];

  it.each(Object.keys(nodePropertiesSchema.shape))('%s is never lost without a word', (key) => {
    if (WITHOUT_MEANING.includes(key)) return;
    expect(OTHER).toHaveProperty(key);
    for (const kind of [layer(1), text(1, 'Hi')]) {
      const { store, baseline, nodeOf } = openDesign([kind]);
      store.setProperty(nodeOf(1), key as keyof NodeProperties, OTHER[key]);
      const { steps, refusals, changes } = planSave(store, baseline);
      expect(changes, key).toBe(1);
      expect(steps.length + refusals.length, key).toBeGreaterThan(0);
    }
  });
});

describe('a newer version of the PSD', () => {
  it('changes the same layers and leaves nothing behind', () => {
    const { store, baseline, frame, page, nodeOf } = openDesign([
      group(1, [layer(2), text(3, 'Hi')]),
      layer(4),
    ]);
    const ids = [1, 3, 4].map(nodeOf);
    store.setProperty(nodeOf(3), 'effects', [{ type: 'NOISE' }]);
    store.createNode('ELLIPSE', nodeOf(1), { name: 'Oval' });
    const nodes = [layer(4, 5), group(1, [layer(6), text(3, 'Hello', { visible: false })])];
    const draft = draftOf(nodes, { hash: next, size: { width: 50, height: 50 } });
    const after = applyDraft(store, draft, { frame, page, name: 'Poster', before: baseline });
    expect([1, 3, 4].map((id) => after.entries.find((each) => each.id === id)!.node)).toEqual(ids);
    expect(store.getChildren(frame)).toEqual([ids[2], ids[0]]);
    expect(store.getChildren(ids[0])).toHaveLength(2);
    expect(store.getNode(ids[1]!)!.properties).toMatchObject({ visible: false, effects: [] });
    isClean(store, after);
  });

  it('may have the same layers in any other order and in other groups', () => {
    const { store, baseline, frame, page, nodeOf } = openDesign([
      group(1, [layer(2), layer(3), group(4, [layer(5), layer(6)])]),
      layer(7),
      group(8, [layer(9), layer(10)]),
    ]);
    const orders = [
      [layer(10), group(8, [layer(5), group(4, [layer(9), group(1, [layer(7)])])]), layer(2)],
      [group(4, [layer(2), layer(10), layer(7)]), layer(9), group(8, [group(1, [layer(5)])])],
      [group(1, [layer(3), layer(2)]), layer(7), layer(5), layer(6), layer(9), layer(10)],
    ];
    let before = baseline;
    const stay = nodeOf(7);
    for (const nodes of orders) {
      before = applyDraft(store, draftOf(nodes), { frame, page, name: 'Poster', before });
      const idOf = (node: string) => before.entries.find((each) => each.node === node)?.id;
      const inside = (id: string): unknown[] =>
        store.getChildren(id).map((child) => [idOf(child), ...inside(child)]);
      const wanted = (each: DraftNode): unknown[] => [
        each.id,
        ...(each.children ?? []).map(wanted),
      ];
      expect(inside(frame)).toEqual(nodes.map(wanted));
      expect(before.entries.find(({ id }) => id === 7)!.node).toBe(stay);
      isClean(store, before);
    }
  });

  it('that cannot be changed is shown all the same', () => {
    const problem = 'Only RGB documents can be changed here.';
    const { store, baseline, frame } = openDesign([layer(1)], { problem });
    isClean(store, baseline);
    store.createNode('ELLIPSE', frame);
    expect(planSave(store, baseline).refusals).toEqual([{ text: problem }]);
  });
});
