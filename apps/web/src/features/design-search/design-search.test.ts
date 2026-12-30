import { DocumentStore, joinId, type NodeInput, type NodeType } from '@design-studio/document';
import { EditorController } from '@design-studio/editor-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesignSearch, hitsOf } from './design-search.js';

const cleanups: (() => void)[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanups.splice(0).forEach((clean) => clean());
  vi.useRealTimers();
});

const at = (x: number, y: number) => ({ bounds: { x, y, width: 100, height: 20 } });

function editor() {
  const store = new DocumentStore();
  const add = (type: NodeType, parent?: string, properties: NodeInput = {}) => {
    let id = '';
    store.transact('test', () => (id = store.createNode(type, parent, properties)));
    return id;
  };
  const [one, two, three] = ['One', 'Two', 'Three'].map((name) => add('PAGE', undefined, { name }));
  const controller = new EditorController(store, { mac: true });
  controller.resizeView({ width: 1000, height: 800 });
  const search = new DesignSearch(controller);
  cleanups.push(() => {
    search.dispose();
    controller.dispose();
    store.dispose();
  });
  const results = () => hitsOf(search.state.value.pages).map(({ id }) => id);
  const ask = (query: string) => {
    search.open();
    vi.runAllTimers();
    search.setQuery(query);
    return results();
  };
  const selected = () => controller.selection.value.nodeIds;
  const active = () => search.state.value.active;
  return { store, add, one: one!, two: two!, three: three!, controller, search, results, ask, selected, active };
}

describe('going through results', () => {
  it('visits every result on every page and starts again, in both directions', () => {
    const { add, one, two, three, controller, search, ask, selected } = editor();
    // Added back to front, while the results follow the layer list.
    const b = add('TEXT', one, { characters: 'quà b' });
    const a = add('TEXT', one, { characters: 'quà a' });
    const c = add('TEXT', two, { characters: 'quà c' });
    const d = add('TEXT', three, { characters: 'quà d' });
    controller.setPage(two);
    expect(ask('qua')).toEqual([c, a, b, d]);
    const visited = [1, 1, 1, 1, 1, -1, -1].map((direction) => {
      search.step(direction as 1 | -1);
      return [...selected(), controller.pageId];
    });
    expect(visited).toEqual([[c, two], [a, one], [b, one], [d, three], [c, two], [d, three], [b, one]]);
    // Someone who chooses a page themselves wants to see its results first.
    controller.setPage(three);
    expect(ask('qua')).toEqual([d, a, b, c]);
  });

  it('goes to a result also when Enter comes before the design has been read', () => {
    const { add, one, search, selected } = editor();
    const text = add('TEXT', one, { characters: 'Kho báu' });
    search.open();
    search.setQuery('kho bau');
    search.step(1);
    expect(selected()).toEqual([text]);
  });

  it('lets the arrow keys choose without going, and Enter goes there', () => {
    const { add, one, search, ask, selected, active } = editor();
    const [c, b, a] = ['c', 'b', 'a'].map((name) => add('FRAME', one, { name: `Ô ${name}` }));
    ask('o ');
    expect(active()).toBe(a);
    search.move(1);
    expect(active()).toBe(b);
    expect(selected()).toEqual([]);
    search.step(1);
    expect(selected()).toEqual([b]);
    search.step(1);
    expect(selected()).toEqual([c]);
    search.move(1);
    expect(active()).toBe(a);
    search.goTo(c!);
    expect(selected()).toEqual([c]);
    expect(active()).toBe(c);
  });

  it('brings a layer into view that is far away or too small to see', () => {
    const { add, one, controller, search, ask } = editor();
    const near = add('TEXT', one, { characters: 'near', ...at(10, 10) });
    const far = add('TEXT', one, { characters: 'far', ...at(9000, 9000) });
    controller.camera.set({ x: 0, y: 0, zoom: 1 });
    ask('near');
    search.goTo(near);
    expect(controller.camera.value).toEqual({ x: 0, y: 0, zoom: 1 });
    ask('far');
    search.goTo(far);
    const { x, y, width, height } = controller.visibleArea();
    expect([x + width / 2, y + height / 2]).toEqual([9050, 9010]);
    controller.camera.set({ x: 0, y: 0, zoom: 0.05 });
    search.goTo(far);
    expect(controller.camera.value.zoom).toBe(1);
  });

  it('selects the layer inside of an instance, or the instance when that layer is gone', () => {
    const { add, one, two, controller, store, search, ask, selected } = editor();
    const button = add('COMPONENT', one, { name: 'Button' });
    const label = add('TEXT', button, { characters: 'Mua ngay' });
    const instance = add('INSTANCE', two, { componentRef: button });
    ask('mua');
    const inner = joinId(instance, label);
    search.goTo(inner);
    expect(controller.pageId).toBe(two);
    expect(selected()).toEqual([inner]);
    controller.selection.clear();
    store.transact('test', () => store.deleteNode(label));
    search.goTo(inner);
    expect(selected()).toEqual([instance]);
    vi.runAllTimers();
    expect(search.state.value.pages).toEqual([]);
  });
});

describe('while others edit', () => {
  it('follows changes a moment later and keeps the chosen result', () => {
    const { store, add, one, search, ask, results, active } = editor();
    const back = add('TEXT', one, { characters: 'gold 1' });
    const front = add('TEXT', one, { characters: 'gold 2' });
    ask('gold');
    search.move(1);
    expect(active()).toBe(back);
    const newer = add('TEXT', one, { characters: 'gold 3' });
    expect(results()).toEqual([front, back]);
    vi.advanceTimersByTime(250);
    expect(results()).toEqual([newer, front, back]);
    expect(active()).toBe(back);
    store.transact('test', () => store.deleteNode(back));
    vi.advanceTimersByTime(250);
    expect(results()).toEqual([newer, front]);
    expect(active()).toBe(front);
  });

  it('does nothing while it is closed, and knows everything when it opens again', () => {
    const { add, one, search, ask, results } = editor();
    ask('gold');
    search.close();
    const text = add('TEXT', one, { characters: 'gold' });
    expect(vi.getTimerCount()).toBe(0);
    search.open();
    vi.runAllTimers();
    expect(results()).toEqual([text]);
  });
});
