import { DEFAULT_LOOK, placeEffects, type Effect, type EffectLook } from '@design-studio/effects';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { describe, expect, it } from 'vitest';
import { isLayerRow, listRows } from '../psd-viewer/tree-rows.js';
import {
  atBack,
  beside,
  effectDropAt,
  inFront,
  unitsBeyond,
  type EffectPlace,
  type Surroundings,
} from './placing.js';

const [back, a, b, front] = [layer('back'), layer('a'), layer('b'), layer('front')];
const box = group('box', [a, b]);
const nodes = [back, box, front];
const isVisible = () => true;
const expanded = new Set([box.id]);

const newEffect = (id: string, look: Partial<EffectLook> = {}): Effect => ({
  ...{ id, kind: 'picture', name: id, look: { ...DEFAULT_LOOK, ...look }, files: [] },
  facts: { box: { x: 0, y: 0, width: 1, height: 1 } },
});
const around = (effects: Effect[], id = 'fx', of = nodes): Surroundings => ({
  ...{ nodes: of, original: of, id, placed: placeEffects(of, effects) },
});
/** The whole list from top to bottom, with a dash for each level. */
const list = (effects: Effect[], of = nodes) =>
  listRows(of, expanded, isVisible, placeEffects(of, effects)).map(
    (row) =>
      '-'.repeat(row.depth) + (isLayerRow(row) ? row.node.name : `*${row.placed.effect.name}`),
  );
const moved = (effects: Effect[], place: EffectPlace | undefined, id = 'fx') =>
  effects.map((effect) =>
    effect.id === id ? { ...effect, look: { ...effect.look, ...place! } } : effect,
  );

describe('effects in the list of layers', () => {
  it('are where they are drawn', () => {
    const effects = [newEffect('top'), newEffect('fx')];
    const place = beside(around(effects), a.id, 'above');
    expect(list(moved(effects, place))).toEqual([
      ...['*top', 'front', 'box', '-b', '-*fx', '-a', 'back'],
    ]);
  });

  it('are not in the list while their group is closed', () => {
    const effects = moved([newEffect('fx')], beside(around([]), a.id, 'above'));
    const rows = listRows(nodes, new Set(), isVisible, placeEffects(nodes, effects));
    expect(rows.every(isLayerRow)).toBe(true);
  });
});

describe('dropping an effect in the list', () => {
  /** The list after the effect was dropped. From top to bottom: fx, front, box, b, a, back. */
  const drop = (position: number, effects = [newEffect('fx')], of = nodes) => {
    const rows = listRows(of, expanded, isVisible, placeEffects(of, effects));
    const found = effectDropAt(around(effects, 'fx', of), rows, position);
    return found && { ...found, list: list(moved(effects, found.place), of) };
  };

  it('puts it above or below the row, also into and out of a group', () => {
    expect(drop(1.8)).toMatchObject({
      ...{ row: front.id, mark: 'after' },
      list: ['front', '*fx', 'box', '-b', '-a', 'back'],
    });
    expect(drop(4.2)!.list).toEqual(['front', 'box', '-b', '-*fx', '-a', 'back']);
    expect(drop(4.8)!.list).toEqual(['front', 'box', '-b', '-a', '-*fx', 'back']);
    expect(drop(5.2)!.list).toEqual(['front', 'box', '-b', '-a', '*fx', 'back']);
    expect(drop(5.8)!.list).toEqual(['front', 'box', '-b', '-a', 'back', '*fx']);
    expect(drop(99)!.list).toEqual(['front', 'box', '-b', '-a', 'back', '*fx']);
  });

  it('puts it in front in a group from the middle of its row', () => {
    expect(drop(2.5)).toMatchObject({
      ...{ row: box.id, mark: 'inside' },
      list: ['front', 'box', '-*fx', '-b', '-a', 'back'],
    });
  });

  it('puts it between other effects', () => {
    const effects = [newEffect('low', { order: 1 }), newEffect('high', { order: 2 })];
    // From top to bottom: high, low, fx.
    const all = [...effects, newEffect('fx')];
    expect(drop(0.2, all)!.list.slice(0, 3)).toEqual(['*fx', '*high', '*low']);
    expect(drop(0.8, all)!.list.slice(0, 3)).toEqual(['*high', '*fx', '*low']);
    expect(drop(2.5, all)).toBeUndefined();
  });

  it('never separates clipped layers from their base', () => {
    const [base, clipped] = [layer('base'), { ...layer('clipped'), clipped: true }];
    const of = [back, base, clipped, front];
    // From top to bottom: fx, front, clipped, base, back.
    expect(drop(2.8, undefined, of)).toMatchObject({ row: base.id, mark: 'after' });
    expect(drop(3.2, undefined, of)).toMatchObject({ row: clipped.id, mark: 'before' });
  });
});

describe('going to the front and to the back', () => {
  it('passes other effects as well', () => {
    const effects = [newEffect('fx', { order: 1 }), newEffect('x', { order: 2 })];
    expect(list(moved(effects, inFront(around(effects)))).slice(0, 2)).toEqual(['*fx', '*x']);
    const below = moved(effects, atBack(around(effects, 'x')), 'x');
    expect(list(moved(below, atBack(around(below)))).slice(-3)).toEqual(['back', '*x', '*fx']);
  });

  it('meets one layer after the other, also in groups', () => {
    const names = (effects: Effect[], side: 'above' | 'below') =>
      unitsBeyond(around(effects), side, isVisible).map(({ base }) => base.name);
    const effects = [newEffect('fx')];
    expect(names(effects, 'below')).toEqual(['front', 'b', 'a', 'back']);
    expect(names(effects, 'above')).toEqual([]);
    const between = moved(effects, beside(around(effects), b.id, 'below'));
    expect(names(between, 'below')).toEqual(['a', 'back']);
    expect(names(between, 'above')).toEqual(['b', 'front']);
  });

  it('leaves out what is switched off, and takes clipped layers together', () => {
    const [base, clipped] = [layer('base'), { ...layer('clipped'), clipped: true }];
    const of = [back, base, clipped, front];
    const isOn = (node: { id: number }) => node.id !== front.id;
    expect(
      unitsBeyond(around([newEffect('fx')], 'fx', of), 'below', isOn).map((unit) => unit.base.name),
    ).toEqual(['base', 'back']);
  });
});
