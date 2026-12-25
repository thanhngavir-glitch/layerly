import { Signal } from '@design-studio/editor-engine';
import type { PsdNode } from '@design-studio/psd-io';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { beforeEach, describe, expect, it } from 'vitest';
import { Arrangement, type Selection } from './arrangement.js';

const [paper, icon, text, far] = [
  layer('paper', { locked: true }),
  layer('icon'),
  layer('text', { frame: { x: 20, y: 0, width: 10, height: 10 } }),
  layer('far'),
];
const popup = group('popup', [icon, text], { frame: { x: 0, y: 0, width: 30, height: 10 } });
const tree = [paper, popup, far];
const ids = (...nodes: PsdNode[]) => new Set(nodes.map(({ id }) => id));

let clock = 0;
let selection: Signal<Selection>;
let arrangement: Arrangement;
beforeEach(() => {
  clock = 0;
  selection = new Signal<Selection>({ ids: new Set() });
  arrangement = new Arrangement(tree, selection, () => clock);
});
const xOf = ({ id }: PsdNode) => arrangement.find(id)!.node.frame.x;
const names = () => arrangement.nodes.value.map(({ name }) => name);

describe('undo and redo', () => {
  it('go through moves, the order and what is switched off, one step each', () => {
    arrangement.move(ids(icon), { x: 5, y: 0 });
    arrangement.place(ids(far), { index: 0 });
    arrangement.setVisible([text.id], false);
    expect([xOf(icon), names(), arrangement.isVisible(text)]).toEqual([
      5,
      ['far', 'paper', 'popup'],
      false,
    ]);
    arrangement.undo();
    expect(arrangement.isVisible(text)).toBe(true);
    arrangement.undo();
    expect(names()).toEqual(['paper', 'popup', 'far']);
    expect(xOf(icon)).toBe(5);
    arrangement.undo();
    expect(arrangement.nodes.value).toBe(tree);
    expect(arrangement.canUndo).toBe(false);
    for (let step = 0; step < 3; step += 1) arrangement.redo();
    expect([xOf(icon), names()[0], arrangement.isVisible(text)]).toEqual([5, 'far', false]);
    expect(arrangement.canRedo).toBe(false);
  });

  it('selects again what was selected then', () => {
    selection.publish({ ids: ids(icon) });
    arrangement.move(ids(icon), { x: 5, y: 0 });
    selection.publish({ ids: ids(far) });
    arrangement.undo();
    expect(selection.value.ids).toEqual(ids(icon));
  });

  it('forget what was undone once something else is changed', () => {
    arrangement.move(ids(icon), { x: 5, y: 0 });
    arrangement.undo();
    arrangement.move(ids(far), { x: 1, y: 0 });
    expect(arrangement.canRedo).toBe(false);
  });

  it('ignore steps that change nothing', () => {
    arrangement.move(ids(icon), { x: 0, y: 0 });
    arrangement.place(ids(far), { index: 3 });
    arrangement.setVisible([text.id], true);
    arrangement.resetPlaces();
    arrangement.resetVisibility();
    expect(arrangement.canUndo).toBe(false);
  });

  it('take back presses of an arrow key together, until there is a pause', () => {
    const press = (key: string) => arrangement.move(ids(icon), { x: 1, y: 0 }, key);
    press('icon');
    clock += 100;
    press('icon');
    clock += 5000;
    press('icon');
    clock += 100;
    press('other');
    expect(xOf(icon)).toBe(4);
    const seen = [];
    while (arrangement.canUndo) {
      arrangement.undo();
      seen.push(xOf(icon));
    }
    expect(seen).toEqual([3, 2, 0]);
  });
});

describe('dragging', () => {
  it('is one step, counted from its start and by whole pixels', () => {
    arrangement.startDrag(ids(popup));
    arrangement.dragBy({ x: 3.4, y: 0 });
    arrangement.dragBy({ x: 7.6, y: -2.2 });
    arrangement.endDrag();
    expect(arrangement.find(text.id)!.node.frame).toMatchObject({ x: 28, y: -2 });
    arrangement.undo();
    expect(arrangement.nodes.value).toBe(tree);
  });

  it('can be cancelled, and leaves nothing to undo', () => {
    arrangement.startDrag(ids(popup));
    arrangement.dragBy({ x: 9, y: 0 });
    arrangement.cancelDrag();
    arrangement.dragBy({ x: 20, y: 0 });
    expect(arrangement.nodes.value).toBe(tree);
    expect([arrangement.canUndo, arrangement.isMoved.value]).toEqual([false, false]);
    arrangement.startDrag(ids(popup));
    arrangement.dragBy({ x: 9, y: 0 });
    arrangement.dragBy({ x: 0, y: 0 });
    arrangement.endDrag();
    expect(arrangement.canUndo).toBe(false);
  });

  it('leaves out what is locked and what comes along anyway', () => {
    expect(arrangement.movable(ids(paper, popup, icon, far))).toEqual(ids(popup, far));
    const locked = new Arrangement([group('g', [icon], { locked: true })], selection);
    expect(locked.movable(ids(icon))).toEqual(new Set());
  });
});

describe('knowing what has changed', () => {
  it('does not count something that is back in its place', () => {
    arrangement.move(ids(icon), { x: 5, y: 0 });
    expect(arrangement.isMoved.value).toBe(true);
    arrangement.move(ids(icon), { x: -5, y: 0 });
    expect(arrangement.isMoved.value).toBe(false);
    arrangement.move(ids(icon), { x: 5, y: 0 });
    arrangement.resetPlaces();
    expect(arrangement.nodes.value).toBe(tree);
    arrangement.undo();
    expect(arrangement.isMoved.value).toBe(true);
  });

  it('sees when a group looks different on its own', () => {
    const looks = () => arrangement.looksOriginal(arrangement.find(popup.id)!.node);
    arrangement.move(ids(popup), { x: 5, y: 5 });
    arrangement.place(ids(popup), { index: 0 });
    expect(looks()).toBe(true);
    arrangement.move(ids(icon), { x: 1, y: 0 });
    expect(looks()).toBe(false);
    expect(arrangement.looksOriginal(arrangement.find(icon.id)!.node)).toBe(true);
    arrangement.undo();
    expect(looks()).toBe(true);
    arrangement.setVisible([icon.id], false);
    expect(looks()).toBe(false);
  });

  it('sees when only the layers in a mask were moved', () => {
    const picture = { x: 0, y: 0, width: 5, height: 5, hash: 'mask', bytes: 1 };
    const masked = group('masked', [icon], { mask: { outside: 0, picture } });
    const other = new Arrangement([masked], selection);
    other.move(ids(icon), { x: 3, y: 0 });
    expect(other.looksOriginal(other.find(masked.id)!.node)).toBe(false);
  });
});
