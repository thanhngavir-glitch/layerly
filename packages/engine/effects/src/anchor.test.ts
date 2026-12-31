import type { PsdNode } from '@design-studio/psd-io';
import { describe, expect, it } from 'vitest';
import {
  anchorTo,
  DEFAULT_LOOK,
  findAnchor,
  layerBelow,
  packEffects,
  placementText,
  placeEffects,
  type Anchor,
  type Effect,
} from './index.js';

let next = 0;
const layer = (name: string, more: Partial<PsdNode> = {}): PsdNode => ({
  ...{ id: (next += 1), name, kind: 'pixel', visible: true, opacity: 1, blend: 'normal' },
  ...{ clipped: false, frame: { x: 0, y: 0, width: 1, height: 1 }, warnings: [] },
  ...more,
});
const group = (name: string, ...children: PsdNode[]) => layer(name, { kind: 'group', children });
const effect = (id: string, look: Partial<Effect['look']> = {}, more: Partial<Effect> = {}) => ({
  ...{ id, kind: 'picture' as const, name: id, look: { ...DEFAULT_LOOK, ...look } },
  ...{ facts: { box: { x: -10, y: -5, width: 20, height: 10 }, frames: 2, duration: 0.5 } },
  files: [],
  ...more,
});

const icon = layer('Icon');
const button = group('Button', layer('Plate'), icon);
const nodes = [layer('Back'), button, layer('Front')];
const to = (id: number, side: Anchor['side'], of: readonly PsdNode[] = nodes) =>
  anchorTo(of, id, side)!;

describe('the layer of an effect', () => {
  it('is found by its number after it was renamed and moved', () => {
    const before = [layer('Back', { photoshopId: 5 }), layer('Glow', { photoshopId: 9 })];
    const anchor = to(before[1]!.id, 'above', before);
    const glow = layer('Shine', { photoshopId: 9 });
    expect(findAnchor([group('New', glow), layer('Glow', { photoshopId: 7 })], anchor)).toBe(glow);
    expect(findAnchor([layer('Glow', { photoshopId: 7 })], anchor)).toBeUndefined();
  });

  it('is found by its names where there are no numbers', () => {
    const anchor = to(icon.id, 'above');
    expect(anchor).toEqual({ side: 'above', path: ['Button', 'Icon'], nth: 0 });
    const moved = layer('Icon');
    expect(findAnchor([moved, group('Button', layer('Plate'))], anchor)).toBe(moved);
    // Two of them could be meant.
    expect(findAnchor([moved, layer('Icon')], anchor)).toBeUndefined();
  });

  it('is told apart from others with the same name', () => {
    const twins = [layer('Star'), layer('Star'), layer('Star')];
    expect(findAnchor(twins, to(twins[1]!.id, 'below', twins))).toBe(twins[1]);
  });
});

describe('the order of effects', () => {
  const order = (...effects: ReturnType<typeof effect>[]) =>
    placeEffects(nodes, effects).map((placed) => [placed.effect.id, placed.slot]);

  it('follows the layers, and then what people chose', () => {
    expect(
      order(
        effect('top'),
        effect('b', { anchor: to(icon.id, 'above'), order: 2 }),
        effect('a', { anchor: to(icon.id, 'above'), order: 1 }),
        effect('front', { anchor: to(nodes[2]!.id, 'above'), order: 9 }),
        effect('under', { anchor: to(nodes[0]!.id, 'below') }),
      ),
    ).toEqual([
      ['under', { index: 0 }],
      ['a', { parentId: button.id, index: 2 }],
      ['b', { parentId: button.id, index: 2 }],
      ['front', { index: 3 }],
      ['top', { index: 3 }],
    ]);
  });

  it('puts an effect on top when its layer is gone, and says so', () => {
    const anchor = { side: 'below' as const, path: ['Old'], nth: 0 };
    expect(placeEffects(nodes, [effect('lost', { anchor })])).toMatchObject([
      { slot: { index: 3 }, isLost: true },
    ]);
  });

  it('keeps clipped layers together with their base', () => {
    const clipped = [layer('Base'), layer('A', { clipped: true }), layer('B', { clipped: true })];
    const slotOf = (index: number, side: Anchor['side']) =>
      placeEffects(clipped, [effect('x', { anchor: to(clipped[index]!.id, side, clipped) })])[0]!
        .slot.index;
    expect([slotOf(0, 'above'), slotOf(1, 'above'), slotOf(1, 'below')]).toEqual([3, 3, 0]);
  });

  it('knows the next layer below every place', () => {
    expect(layerBelow(nodes, { index: 0 })).toBeNull();
    expect(layerBelow(nodes, { index: 2 })).toEqual(['Button']);
    expect(layerBelow(nodes, { parentId: button.id, index: 1 })).toEqual(['Button', 'Plate']);
    expect(layerBelow(nodes, { parentId: button.id, index: 0 })).toEqual(['Back']);
  });
});

describe('an archive', () => {
  const file = (name: string) => ({ name, hash: 'h', size: 1, type: 't', role: 'frame' as const });

  it('says where everything belongs', () => {
    const anchor = to(icon.id, 'above');
    const look = { x: 30, y: 40.12345, scale: 2, fps: 8, anchor, blend: 'additive' as const };
    const glow = effect('glow', look, { kind: 'sequence', files: [file('1.png')] });
    const { files, description } = packEffects(
      { name: 'A.psd', width: 100, height: 50, layers: nodes },
      [effect('back', { anchor: to(nodes[0]!.id, 'below') }), glow],
      new Set(['glow']),
    );
    expect(files.map(({ path }) => path)).toEqual(['glow/1.png']);
    expect(description).toMatchObject({
      document: { name: 'A.psd', width: 100, height: 50 },
      effects: [
        {
          ...{ name: 'glow', kind: 'sequence', drawingOrder: 1, blending: 'additive' },
          layerBelow: ['Button', 'Icon'],
          position: { x: 30, y: 40.123 },
          pivot: { x: 10, y: 5 },
          originalSize: { width: 20, height: 10 },
          size: { width: 40, height: 20 },
          ...{ frames: 2, framesPerSecond: 8, duration: 0.25 },
          files: [{ role: 'frame', path: 'glow/1.png' }],
        },
      ],
    });
  });

  const pathsOf = (...effects: Effect[]) =>
    packEffects({ name: 'A', width: null, height: null }, effects).files.map(({ path }) => path);
  const spine = (name: string, ...names: string[]) => {
    const roles = ['skeleton', 'atlas', 'page'] as const;
    const files = names.map((title, index) => ({ ...file(title), role: roles[index]! }));
    return effect(name, {}, { name, kind: 'spine', files });
  };

  it('has a skeleton with the endings of Spine', () => {
    for (const ending of ['', '.bytes', '.txt'])
      expect(pathsOf(spine('Hero', `h.skel${ending}`, `h.atlas${ending}`, 'h.png'))).toEqual([
        ...['Hero/h.skel', 'Hero/h.atlas', 'Hero/h.png'],
      ]);
    const long = 'n'.repeat(300);
    const [skeleton, atlas] = pathsOf(spine('Hero', `${long}.skel.bytes`, `${long}.atlas.txt`));
    expect([skeleton, atlas]).toEqual([
      expect.stringMatching(/n\.skel$/),
      expect.stringMatching(/n\.atlas$/),
    ]);
    const kept = { ...file('h.skel.bytes'), role: 'attachment' as const };
    expect(pathsOf(effect('x', {}, { name: 'X', kind: 'file', files: [kept] }))).toEqual([
      'X/h.skel.bytes',
    ]);
  });

  it('keeps effects with the same name apart, also from the text', () => {
    const files = ['h.skel', 'h.atlas'];
    expect(
      pathsOf(spine('Hero', ...files), spine('hero', ...files), spine('placement.txt', ...files)),
    ).toEqual([
      ...['Hero/h.skel', 'Hero/h.atlas', 'hero 2/h.skel', 'hero 2/h.atlas'],
      ...['placement.txt 2/h.skel', 'placement.txt 2/h.atlas'],
    ]);
  });

  it('leaves JSON of Spine as it is, and says so', () => {
    const textOf = (one: Effect) => {
      const document = { name: 'A.psd', width: 100, height: 50, layers: nodes };
      return placementText(packEffects(document, [one]).description);
    };
    const json = spine('Hero', 'h.json', 'h.atlas.txt', 'h.png');
    expect(pathsOf(json)).toEqual(['Hero/h.json', 'Hero/h.atlas', 'Hero/h.png']);
    expect(textOf(json)).toContain('Note: Spine only gave JSON');
    const binary = textOf(spine('Hero', 'h.skel.bytes', 'h.atlas.txt', 'h.png'));
    expect(binary).not.toContain('JSON');
    expect(binary).toContain('    Hero/h.skel (skeleton)');
  });

  it('describes everything in lines for people', () => {
    const anchor = to(icon.id, 'above');
    const glow = effect('glow', { x: 30, y: 12, scale: 2, anchor }, { name: 'Two\nlines' });
    const document = { name: 'A.psd', width: 100, height: 50, layers: nodes };
    const lines = placementText(packEffects(document, [glow]).description).split('\n');
    for (const line of [
      ...['  Name: A.psd', '  Width: 100', 'Effect: Two lines', '  Drawing order: 1'],
      ...['  Layer below: "Button" > "Icon"', '  Position: x 30, y 12', '  Hidden: no'],
      '  Tied to: side above, layer "Button" > "Icon", isMissing no',
    ])
      expect(lines).toContain(line);
  });

  it('has only safe and different paths', () => {
    const names = ['../../a.png', 'A.png', '..\\con', 'b/c.png', '..'].map(file);
    const { files } = packEffects({ name: 'A', width: null, height: null }, [
      effect('1', {}, { name: '../up', files: names }),
      effect('2', {}, { name: '.. up', files: [file('x')] }),
    ]);
    const paths = files.map(({ path }) => path);
    expect(new Set(paths.map((path) => path.toLowerCase())).size).toBe(paths.length);
    for (const path of paths) expect(path).toMatch(/^[^/\\.][^/\\]*\/[^/\\.][^/\\]*$/);
  });
});
