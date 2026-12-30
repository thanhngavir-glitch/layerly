import { DocumentStore, joinId, type NodeInput, type NodeType } from '@design-studio/document';
import { EditorController } from '@design-studio/editor-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesignIndex, type PageHits } from './design-index.js';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

function design() {
  const store = new DocumentStore();
  const add = (type: NodeType, parent?: string, properties: NodeInput = {}) => {
    let id = '';
    store.transact('test', () => (id = store.createNode(type, parent, properties)));
    return id;
  };
  const page = add('PAGE', undefined, { name: 'Page 1' });
  const controller = new EditorController(store, { mac: true });
  const onStale = vi.fn();
  const index = new DesignIndex(store, onStale);
  cleanups.push(() => {
    index.dispose();
    controller.dispose();
    store.dispose();
  });
  const find = (query: string, first?: string) => {
    index.refresh();
    return index.find(query, first);
  };
  const ids = (query: string) => idsOf(find(query));
  const names = (query: string) => find(query).flatMap(({ hits }) => hits.map(({ name }) => name));
  return { store, add, page, controller, index, onStale, find, ids, names, commands: controller.commands };
}
const idsOf = (pages: PageHits[]) => pages.flatMap(({ hits }) => hits.map(({ id }) => id));

describe('finding texts and layers in a design', () => {
  it('finds texts by their words and all layers by name, without marks and capitals', () => {
    const { add, page, ids } = design();
    const frame = add('FRAME', page, { name: 'Màn Nhiệm vụ' });
    const text = add('TEXT', frame, { name: 'Tiêu đề', characters: 'Danh sách nhiệm\nvụ'.normalize('NFD') });
    const road = add('TEXT', frame, { name: 'Label', characters: 'Đường tới lâu đài' });
    expect(ids('nhiem vu')).toEqual([frame, text]);
    expect(ids('NHIỆM VỤ')).toEqual([frame, text]);
    expect(ids(' duong ')).toEqual([road]);
    expect(ids('tieu de')).toEqual([text]);
    expect(ids('dragon')).toEqual([]);
    expect(ids(' ')).toEqual([]);
  });

  it('goes through all pages, the wanted one first, in the order of the layer list', () => {
    const { add, page, find } = design();
    const second = add('PAGE', undefined, { name: 'Shop' });
    const third = add('PAGE', undefined, { name: 'Gold page' });
    const back = add('RECTANGLE', page, { name: 'Gold back' });
    const front = add('FRAME', page, { name: 'Gold front' });
    const inside = add('TEXT', front, { characters: 'gold' });
    const other = add('TEXT', second, { characters: '100 gold' });
    expect(find('gold', second)).toMatchObject([
      { id: second, name: 'Shop', hits: [{ id: other, text: '100 gold' }] },
      { id: page, name: 'Page 1', hits: [{ id: front }, { id: inside }, { id: back }] },
    ]);
    expect(find('gold', third).map(({ id }) => id)).toEqual([page, second]);
  });

  it('says what is hidden or locked, also by a layer around it', () => {
    const { add, page, find } = design();
    const frame = add('FRAME', page, { visible: false });
    add('TEXT', frame, { characters: 'secret one' });
    add('TEXT', page, { characters: 'secret two', locked: true });
    add('TEXT', page, { characters: 'secret three' });
    expect(find('secret')[0]!.hits).toMatchObject([
      { text: 'secret three', isHidden: false, isLocked: false },
      { text: 'secret two', isHidden: false, isLocked: true },
      { text: 'secret one', isHidden: true, isLocked: false },
    ]);
  });

  it('finds the words of a picture that came from a PSD', () => {
    const { add, page, ids } = design();
    const psdLayer = { id: 5, from: 'x', box: { x: 0, y: 0, width: 1, height: 1 }, texts: { a: 'Phần\u0003thưởng' } };
    const picture = add('RECTANGLE', page, { name: 'Layer 5', psdLayer });
    expect(ids('phan thuong')).toEqual([picture]);
  });
});

describe('texts inside of instances', () => {
  function withButton() {
    const all = design();
    const { controller, commands, page } = all;
    const button = commands.create('FRAME', { x: 0, y: 0, width: 200, height: 60 }, page);
    const label = commands.create('TEXT', { x: 0, y: 0, width: 80, height: 20 }, button);
    commands.edit([label], () => ({ characters: 'Chơi ngay' }));
    commands.components.create([button]);
    const second = commands.addPage();
    controller.setPage(second);
    const place = () => commands.components.placeAt(button, { x: 400, y: 300 })!;
    return { ...all, button, label, second, place };
  }

  it('finds the words from the component, and then its own words instead', () => {
    const { store, controller, commands, index, place, label, ids, find } = withButton();
    const [first, other] = [place(), place()];
    const inner = joinId(first, label);
    expect(ids('choi ngay').sort()).toEqual([label, inner, joinId(other, label)].sort());
    expect(controller.scene.getNode(inner)?.properties.characters).toBe('Chơi ngay');

    commands.edit([inner], () => ({ characters: 'Nhận quà' }));
    expect(index.isStale).toBe(true);
    expect(ids('nhan qua')).toEqual([inner]);
    expect(find('nhan qua')[0]!.hits[0]!.within?.id).toBe(first);
    expect(ids('choi ngay')).not.toContain(inner);
    commands.undo();
    expect(ids('nhan qua')).toEqual([]);
    expect(ids('choi ngay')).toContain(inner);

    // A change to the component on another page reaches the instances that do not change it.
    store.transact('test', () => store.setProperty(label, 'characters', 'Vào trận'));
    expect(ids('vao tran')).toHaveLength(3);
    expect(ids('choi ngay')).toEqual([]);
  });

  it('finds the words that an instance gives to a property of its component', () => {
    const { controller, commands, page, second, place, label, ids } = withButton();
    const [first, other] = [place(), place()];
    controller.setPage(page);
    const property = commands.properties.follow(label, 'TEXT')!;
    controller.setPage(second);
    commands.properties.choose([first], property, 'Mở rương');
    expect(ids('mo ruong')).toEqual([joinId(first, label)]);
    expect(ids('choi ngay').sort()).toEqual([label, joinId(other, label)].sort());
  });

  it('marks what is hidden in one instance only', () => {
    const { controller, place, label, find } = withButton();
    const [first, other] = [place(), place()];
    controller.commands.setVisible([joinId(first, label)], false);
    controller.commands.setLocked([other], true);
    const hits = find('choi').flatMap((each) => each.hits);
    const stateOf = (id: string) => hits.find((hit) => hit.id === id);
    expect(stateOf(joinId(first, label))).toMatchObject({ isHidden: true, isLocked: false });
    expect(stateOf(joinId(other, label))).toMatchObject({ isHidden: false, isLocked: true });
  });

  it('knows variants by the name that the layer list shows', () => {
    const { controller, button, page, names } = withButton();
    controller.setPage(page);
    controller.commands.properties.addVariant(button);
    const variants = controller.scene.topLevel().flatMap((id) => controller.scene.childrenOf(id));
    const shown = variants.map((id) => controller.scene.getNode(id)!.name);
    expect(shown.length).toBe(2);
    for (const name of shown) expect(names(name)).toContain(name);
  });
});

describe('keeping up with changes', () => {
  it('takes in what somebody else writes, moves, deletes and brings back', () => {
    const { store, add, page, index, onStale, ids, find } = design();
    const frame = add('FRAME', page);
    const text = add('TEXT', frame, { characters: 'one' });
    expect(ids('one')).toEqual([text]);

    const peer = DocumentStore.fromSnapshot(store.snapshot());
    cleanups.push(() => peer.dispose());
    const exchange = () => {
      store.importRemote(peer.exportUpdates());
      peer.importRemote(store.exportUpdates());
    };
    onStale.mockClear();
    let far = '';
    peer.transact('peer', () => {
      peer.replaceText(text, 0, 3, 'two');
      const next = peer.createNode('PAGE', undefined, { name: 'New' });
      far = peer.createNode('TEXT', next, { characters: 'Xin chào two' });
    });
    exchange();
    expect(onStale).toHaveBeenCalled();
    expect(ids('one')).toEqual([]);
    expect(ids('two')).toEqual([text, far]);
    expect(find('two')[1]!.name).toBe('New');

    peer.transact('peer', () => peer.deleteNode(frame));
    exchange();
    expect(ids('two')).toEqual([far]);
    peer.undoLocal();
    exchange();
    expect(ids('two')).toEqual([text, far]);
    expect(index.isStale).toBe(false);
  });

  it('reads nothing for another search, and only the changed layer after a change', () => {
    const { store, add, page, index, ids } = design();
    const layers = Array.from({ length: 50 }, (_, at) =>
      add(at % 2 ? 'TEXT' : 'RECTANGLE', page, { name: `Layer ${at}`, characters: `Text ${at}` }),
    );
    ids('text 7');
    const reads: string[] = [];
    for (const name of ['getProperty', 'getNode', 'readNode'] as const) {
      const original = store[name].bind(store) as (...args: unknown[]) => unknown;
      vi.spyOn(store, name).mockImplementation(((...args: unknown[]) => {
        reads.push(args[0] as string);
        return original(...args);
      }) as never);
    }
    expect(ids('text 9')).toEqual([layers[9]]);
    expect(reads).toEqual([]);

    store.transact('move', () => store.setProperty(layers[0]!, 'bounds', { x: 9, y: 9, width: 9, height: 9 }));
    expect(index.isStale).toBe(false);

    store.transact('type', () => store.insertText(layers[9]!, 0, 'Quà '));
    expect(ids('qua text')).toEqual([layers[9]]);
    expect(new Set(reads)).toEqual(new Set([layers[9]]));
  });

  it('reads a large design in pieces', () => {
    const { store, page, index } = design();
    store.transact('test', () => {
      for (let at = 0; at < 300; at += 1) store.createNode('TEXT', page, { characters: `Text ${at}` });
    });
    let pieces = 0;
    while (!index.refresh(0)) pieces += 1;
    expect(pieces).toBeGreaterThan(100);
    expect(idsOf(index.find('text'))).toHaveLength(300);
  });
});
