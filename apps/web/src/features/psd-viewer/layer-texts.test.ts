import type { PsdNode } from '@design-studio/psd-io';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { describe, expect, it } from 'vitest';
import { textLayersIn } from './layer-texts.js';
import type { PsdViewer } from './viewer.js';

const text = (name: string, x: number, y: number, more: Partial<PsdNode> = {}) =>
  layer(name, { kind: 'text', frame: { x, y, width: 40, height: 10 }, ...more });

describe('textLayersIn', () => {
  const title = text('title', 0, 0);
  const price = text('price', 100, 52);
  const name = text('name', 0, 50);
  const old = text('old', 0, 80, { visible: false });
  const inner = group('inner', [price]);
  const popup = group('popup', [old, inner, name, layer('panel'), title]);
  const all = [title, price, name, old, inner, popup];
  const viewer = {
    node: (id: number) => all.find((node) => node.id === id),
    isVisible: (node: PsdNode) => node.visible,
  } as PsdViewer;
  const read = (...nodes: PsdNode[]) =>
    textLayersIn(
      viewer,
      nodes.map(({ id }) => id),
    ).map((node) => node.name);

  it('reads a group from top to bottom and left to right, without what is hidden', () => {
    expect(read(popup)).toEqual(['title', 'name', 'price']);
  });

  it('takes a hidden text that was chosen itself, and none twice', () => {
    expect(read(old)).toEqual(['old']);
    expect(read(popup, title)).toEqual(['title', 'name', 'price']);
  });

  it('finds nothing in other layers', () => {
    expect(read(layer('picture'))).toEqual([]);
  });
});
