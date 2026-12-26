import { describe, expect, it } from 'vitest';
import type { DocumentStore, NodeProperties } from '@design-studio/document';
import { stampOf } from './baseline.js';
import { planSave } from './plan.js';
import { duplicate, group, HASH, openDesign, text } from './test-design.js';
import { entryOf, keepBreaks, showBreaks, withNewWords, wordsOf } from './words.js';

const picture = { hash: 'c'.repeat(64), box: { x: -2, y: 1, width: 40, height: 12 } };
const write = (store: DocumentStore, node: string, properties: Partial<NodeProperties>) => {
  for (const [key, value] of Object.entries(properties))
    store.setProperty(node, key as keyof NodeProperties, value);
};

describe('a layer that gets other words', () => {
  it('stays where it is, as large and as turned as it was', () => {
    const { store, baseline, nodeOf } = openDesign([group(1, [text(2, 'Hi')])]);
    const [around, node] = [nodeOf(1), nodeOf(2)];
    const { bounds, transform } = store.getNode(node)!.properties;
    const { bounds: outer } = store.getNode(around)!.properties;
    write(store, around, { bounds: { ...outer, x: outer.x + 30 } });
    write(store, node, {
      bounds: { ...bounds, x: 4, width: bounds.width * 2, height: bounds.height * 2 },
      transform: { ...transform, rotation: 30 },
    });
    const matrixOf = () => {
      const step = planSave(store, baseline).steps.find(({ type }) => type === 'transform');
      return step?.type === 'transform' ? step.matrix : [];
    };
    const before = matrixOf();
    const entry = entryOf(store, baseline, node)!;
    const said = { ...picture, words: { 2: 'Hello there' }, from: stampOf(HASH) };
    write(store, node, withNewWords(store, baseline, entry, node, said)!);
    expect(store.getNode(node)!.properties.bounds).toMatchObject({ width: 80, height: 24 });
    expect(before).toHaveLength(6);
    matrixOf().forEach((value, index) => expect(value).toBeCloseTo(before[index]!, 2));
    expect(planSave(store, baseline)).toMatchObject({ refusals: [], notices: [] });
    expect(planSave(store, baseline).steps).toContainEqual({
      ...{ type: 'text', id: 2, text: 'Hello there' },
    });
  });

  it('is named after them when it was before', () => {
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi'), text(2, 'Yes')]);
    const rename = (id: number, name: string) => {
      store.setProperty(nodeOf(id), 'name', name);
      const entry = entryOf(store, baseline, nodeOf(id))!;
      const said = { ...picture, words: { [id]: 'One\u0003two' }, from: stampOf(HASH) };
      return withNewWords(store, baseline, entry, nodeOf(id), said)!.name;
    };
    expect([rename(1, 'Hi'), rename(2, 'Title')]).toEqual(['One two', undefined]);
  });

  it('can be a copy, which has words of its own', () => {
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi')]);
    const copy = duplicate(store, nodeOf(1));
    const entry = entryOf(store, baseline, copy)!;
    const said = { ...picture, words: { 1: 'Bye' }, from: stampOf(HASH) };
    write(store, copy, withNewWords(store, baseline, entry, copy, said)!);
    expect(wordsOf(store, entry, copy)).toEqual({ 1: 'Bye' });
    expect(wordsOf(store, entry, nodeOf(1))).toEqual({ 1: 'Hi' });
  });

  it('is left alone when its picture is of a version nobody knows any more', () => {
    const { store, baseline, nodeOf } = openDesign([text(1, 'Hi')]);
    const entry = entryOf(store, baseline, nodeOf(1))!;
    const said = { ...picture, words: { 1: 'Bye' }, from: 'unknown' };
    expect(withNewWords(store, baseline, entry, nodeOf(1), said)).toBeUndefined();
  });
});

describe('line breaks', () => {
  it('stay of the kind they were, and new ones start a paragraph', () => {
    const before = 'One\u0003two\nthree\u0003four';
    expect(showBreaks(before)).toBe('One\ntwo\nthree\nfour');
    expect(keepBreaks(before, 'One\ntwo\nthree\nfour')).toBe(before);
    expect(keepBreaks(before, 'One\ntwo\nand\nthree\nfour')).toBe(
      'One\u0003two\nand\nthree\u0003four',
    );
    expect(keepBreaks(before, '')).toBe('');
    expect(keepBreaks('aaa', 'aaaa')).toBe('aaaa');
  });
});
