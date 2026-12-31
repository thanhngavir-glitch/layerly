import { DocumentStore, type NodeType } from '@design-studio/document';
import { SceneGraph } from '@design-studio/scene';
import { beforeEach, describe, expect, it } from 'vitest';
import { wordsIn } from './layer-words.js';

let store: DocumentStore;
let page: string;
beforeEach(() => {
  store = new DocumentStore();
  page = store.createNode('PAGE');
});

type Box = [x: number, y: number, width: number, height: number];
const add = (type: NodeType, [x, y, width, height]: Box, parent = page, more = {}) =>
  store.createNode(type, parent, {
    bounds: { x, y, width, height },
    ...more,
  });
const text = (characters: string, box: Box, parent = page, more = {}) =>
  add('TEXT', box, parent, { characters, ...more });
const read = (ids: string[], pictures?: (id: string) => string[] | undefined) => {
  const scene = new SceneGraph(store);
  scene.setPage(page);
  scene.rebuild();
  return wordsIn(scene, ids, pictures);
};

describe('wordsIn', () => {
  it('reads rows from top to bottom and each row from left to right', () => {
    const last = text('Đóng', [0, 200, 80, 20]);
    const right = text('100', [200, 97, 40, 26]);
    const left = text('Vàng', [0, 100, 80, 20]);
    const top = text('Cửa hàng', [120, 0, 80, 20]);
    expect(read([last, right, left, top])).toEqual(['Cửa hàng', 'Vàng', '100', 'Đóng']);
  });

  it('finishes one frame before it goes on to the one beside it', () => {
    const second = add('FRAME', [300, 0, 200, 100]);
    const first = add('FRAME', [0, 0, 200, 100]);
    text('2a', [0, 0, 50, 20], second);
    text('2b', [0, 60, 50, 20], second);
    text('1b', [0, 60, 50, 20], first);
    text('1a', [0, 0, 50, 20], first);
    expect(read([second, first])).toEqual(['1a', '1b', '2a', '2b']);
  });

  it('reads what is in a group along with what is around it', () => {
    const frame = add('FRAME', [0, 0, 400, 200]);
    const prices = add('GROUP', [0, 0, 1, 1], frame);
    text('10', [200, 0, 40, 20], prices);
    text('20', [200, 50, 40, 20], prices);
    text('Sword', [0, 0, 80, 20], frame);
    text('Shield', [0, 50, 80, 20], frame);
    expect(read([frame])).toEqual(['Sword', '10', 'Shield', '20']);
  });

  it('leaves out hidden and empty texts inside, but not a hidden text that was chosen', () => {
    const frame = add('FRAME', [0, 0, 400, 200]);
    const hidden = text('Old', [0, 0, 80, 20], frame, { visible: false });
    text('  ', [0, 40, 80, 20], frame);
    text('New', [0, 80, 80, 20], frame);
    expect(read([frame])).toEqual(['New']);
    expect(read([hidden])).toEqual(['Old']);
  });

  it('keeps the breaks inside of a text and knows the words of pictures', () => {
    const lines = text('Xin chào\nTiếng Việt', [0, 0, 80, 40]);
    const picture = add('RECTANGLE', [0, 100, 80, 20]);
    const plain = add('RECTANGLE', [0, 200, 80, 20]);
    const words = (id: string) => (id === picture ? ['Lưu', 'Hủy'] : undefined);
    expect(read([plain, picture, lines], words)).toEqual(['Xin chào\nTiếng Việt', 'Lưu', 'Hủy']);
  });
});
