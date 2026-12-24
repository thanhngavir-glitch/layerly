import { describe, expect, it } from 'vitest';
import type { RenderNode } from '@design-studio/renderer-api';
import { dashOf, strokePlan, writeSvg, type ExportAssets } from './index.js';

const area = { x: 0, y: 0, width: 40, height: 20 };
const node = (change: Partial<RenderNode> = {}): RenderNode => ({
  id: 'a',
  shape: { kind: 'RECT', width: 40, height: 20 },
  fills: [{ color: [1, 0, 0, 1] }],
  transform: [1, 0, 0, 1, 0, 0],
  bounds: area,
  paintBounds: area,
  scopes: [],
  ...change,
});
const assets: ExportAssets = {
  pictures: new Map(),
  glyphs: () => [],
  font: () => undefined,
  glyphPicture: () => undefined,
};
const stroke = (align: 'INSIDE' | 'OUTSIDE' | 'CENTER') => ({
  paints: [],
  width: 4,
  align,
  cap: 'BUTT' as const,
  join: 'MITER' as const,
  dash: [],
});

describe('writing SVG', () => {
  it('has the size of the layer and its name, which cannot break out of the text', () => {
    const name = '"><script>alert(1)</script>&\u0001';
    const { text, warnings } = writeSvg({ nodes: [node()], area, name }, assets);
    expect(text).toContain('viewBox="0 0 40 20"');
    expect(text).toContain('fill="#ff0000"');
    expect(text).not.toContain('<script');
    expect(text).not.toContain('\u0001');
    expect(warnings).toEqual([]);
  });
  it('tells about a picture that is missing', () => {
    const image = { hash: 'gone', mode: 'FILL' as const, box: { width: 40, height: 20 } };
    const fills = [{ color: [0, 0, 0, 1] as [number, number, number, number], image }];
    const { warnings } = writeSvg({ nodes: [node({ fills: fills as never })], area, name: 'a' }, assets);
    expect(warnings).toEqual(['missing-picture']);
  });
});

describe('strokes', () => {
  it('moves the outline of a rectangle and clips any other shape', () => {
    const corner = (align: 'INSIDE' | 'OUTSIDE' | 'CENTER') =>
      strokePlan(node(), stroke(align)).path!.commands[0]!.values;
    expect([corner('INSIDE'), corner('CENTER'), corner('OUTSIDE')]).toEqual([[2, 2], [0, 0], [-2, -2]]);
    const path = { windingRule: 'NONZERO' as const, commands: [] };
    const oval = node({ shape: undefined, path });
    expect(strokePlan(oval, stroke('INSIDE'))).toEqual({ path, width: 8, clip: 'INSIDE' });
    expect(strokePlan(oval, stroke('CENTER'))).toEqual({ path, width: 4 });
  });
  it('repeats an odd number of dashes and drops dashes without a length', () => {
    expect([dashOf([3]), dashOf([1, 2]), dashOf([0, 0]), dashOf([])]).toEqual([[3, 3], [1, 2], [], []]);
  });
});
