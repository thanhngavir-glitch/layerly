import type { PsdNode } from '@design-studio/psd-io';
import { describe, expect, it } from 'vitest';
import { planStage, type StageStep } from './stage-plan.js';

let next = 0;
const layer = (name: string, more: Partial<PsdNode> = {}): PsdNode => ({
  ...{ id: (next += 1), name, kind: 'pixel', visible: true, opacity: 1, blend: 'normal' },
  ...{ clipped: false, frame: { x: 0, y: 0, width: 9, height: 9 }, warnings: [] },
  ...more,
});
const group = (name: string, children: PsdNode[], more: Partial<PsdNode> = {}) =>
  layer(name, { kind: 'group', blend: 'pass through', children, ...more });
const at = (index: number, parent?: PsdNode) => `${parent?.id ?? ''}/${index}`;

/** What is drawn one after the other, in words. */
const say = (steps: readonly StageStep[]): string[] =>
  steps.map((step) => {
    if (step.kind === 'slot') return '*';
    if (step.kind === 'group') return `${step.node.name}(${say(step.steps).join(' ')})`;
    const names = step.nodes.map(({ name }) => name).join('+');
    return step.kind === 'live' ? `live ${names}` : names;
  });
const plan = (nodes: PsdNode[], ...slots: string[]) =>
  say(planStage(nodes, (node) => node.visible, new Set(slots)));

describe('cutting the layers', () => {
  it('leaves them in one piece without effects', () => {
    const nodes = [layer('a'), group('g', [layer('b', { blend: 'multiply' })]), layer('c')];
    expect(plan(nodes)).toEqual(['a+g+c']);
    expect(plan([])).toEqual([]);
  });

  it('cuts where an effect lies, also at both ends', () => {
    const nodes = [layer('a'), layer('b'), layer('c')];
    expect(plan(nodes, at(0), at(1), at(3))).toEqual(['*', 'a', '*', 'b+c', '*']);
  });

  it('opens groups that only keep layers together', () => {
    const inner = group('g', [layer('b'), layer('c')]);
    expect(plan([layer('a'), inner, layer('d')], at(1, inner))).toEqual(['a+b', '*', 'c+d']);
  });

  it('keeps a group with an opacity or a mask around its effects', () => {
    const inner = group('g', [layer('b'), layer('c')], { opacity: 0.5 });
    expect(plan([layer('a'), inner, layer('d')], at(1, inner))).toEqual(['a', 'g(b * c)', 'd']);
  });

  it('draws layers again that mix with an effect below them', () => {
    const glow = layer('m', { blend: 'multiply' });
    expect(plan([glow, layer('a'), glow, layer('b')], at(1))).toEqual([
      'm',
      '*',
      'a',
      'live m',
      'b',
    ]);
    const inner = group('g', [layer('c'), layer('s', { blend: 'screen' })]);
    expect(plan([layer('a'), inner], at(1))).toEqual(['a', '*', 'c', 'live s']);
  });

  it('does not separate clipped layers from their base', () => {
    const nodes = [layer('base'), layer('x', { clipped: true }), layer('c')];
    expect(plan(nodes, at(2))).toEqual(['base+x', '*', 'c']);
    const inner = group('g', [layer('b')]);
    const stack = [inner, layer('x', { clipped: true }), layer('c')];
    expect(plan(stack, at(0, inner))).toEqual(['g+x', '*', 'c']);
  });

  it('hides effects together with the group they are in', () => {
    const inner = group('g', [layer('b')], { visible: false });
    expect(plan([layer('a'), inner], at(1, inner))).toEqual(['a']);
  });
});
