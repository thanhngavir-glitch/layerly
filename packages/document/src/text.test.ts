import { describe, expect, it } from 'vitest';
import { DocumentStore } from './store.js';

const red = { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL', stops: [] } as const;

function withText(characters: string) {
  const store = new DocumentStore(1);
  let id = '';
  store.transact('create', () => { id = store.createNode('TEXT', undefined, { characters }); });
  const read = () => store.getNode(id)!.properties;
  return { store, id, read };
}

describe('text of a layer', () => {
  it('styles some characters and leaves the rest to the layer', () => {
    const { store, id, read } = withText('Xin chào bạn');
    store.transact('style', () => store.styleText(id, 4, 8, { fontWeight: 700, fills: [red] }));
    expect(read().styledRanges).toEqual([{ start: 4, end: 8, style: { fontWeight: 700, fills: [red] } }]);
    store.transact('style', () => store.styleText(id, 4, 6, { fontWeight: undefined }));
    expect(read().styledRanges).toEqual([
      { start: 4, end: 6, style: { fills: [red] } },
      { start: 6, end: 8, style: { fills: [red], fontWeight: 700 } },
    ]);
  });

  it('gives text typed after a styled word the same style', () => {
    const { store, id, read } = withText('đậm');
    store.transact('style', () => store.styleText(id, 0, 3, { fontWeight: 700 }));
    store.transact('type', () => store.replaceText(id, 3, 3, ' hơn'));
    expect(read().styledRanges).toEqual([{ start: 0, end: 7, style: { fontWeight: 700 } }]);
  });

  it('copies styles with the layer', () => {
    const { store, id, read } = withText('Người Việt');
    store.transact('style', () => store.styleText(id, 6, 10, { fontSize: 32 }));
    let copy = '';
    store.transact('copy', () => { copy = store.createNode('TEXT', undefined, read()); });
    expect(store.getNode(copy)!.properties.styledRanges).toEqual(read().styledRanges);
    store.transact('clear', () => store.setProperty(copy, 'styledRanges', []));
    expect(store.getNode(copy)!.properties.styledRanges).toEqual([]);
    expect(read().styledRanges).toHaveLength(1);
  });

  it('undoes typing and styling separately', () => {
    const { store, id, read } = withText('ab');
    store.transact('type', () => store.replaceText(id, 1, 2, 'xy'));
    store.transact('style', () => store.styleText(id, 0, 3, { fontWeight: 700 }));
    expect(read().characters).toBe('axy');
    store.undoLocal();
    expect(read()).toMatchObject({ characters: 'axy', styledRanges: [] });
    store.undoLocal();
    expect(read().characters).toBe('ab');
  });

  it('keeps what two people type into one text at the same time', () => {
    const first = withText('Việt Nam');
    const second = DocumentStore.fromSnapshot(first.store.snapshot(), 2);
    first.store.transact('type', () => first.store.replaceText(first.id, 0, 0, 'Nước '));
    second.transact('type', () => second.replaceText(first.id, 8, 8, ' đẹp'));
    second.transact('type', () => second.setProperty(first.id, 'characters', 'Việt Nam đẹp lắm'));
    first.store.importRemote(second.exportUpdates());
    second.importRemote(first.store.exportUpdates());
    expect(first.read().characters).toBe('Nước Việt Nam đẹp lắm');
    expect(second.getNode(first.id)!.properties.characters).toBe('Nước Việt Nam đẹp lắm');
  });

  it('tells listeners where the text changed', () => {
    const { store, id } = withText('abc');
    const deltas: unknown[] = [];
    store.onChange(({ delta }) => { if (delta) deltas.push(delta); });
    store.transact('type', () => store.replaceText(id, 1, 1, 'X'));
    expect(deltas).toEqual([[{ retain: 1 }, { insert: 'X' }]]);
  });
});
