import { describe, expect, it } from 'vitest';
import { plainText } from './manifest.js';
import { DEFAULT_LIMITS, openPsd, PsdError, textsOf } from './read.js';
import { makeFlatPsd, makeHeader, makePsd, makeText } from './samples.js';

const RED = [255, 0, 0, 255] as const;
const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

describe('reading a document', () => {
  it('gives the tree from back to front with numbers that stay the same', () => {
    const bytes = makePsd(20, 10, [
      { name: 'Nền', ...box(0, 0, 20, 10), paint: RED },
      {
        name: 'Nút bấm',
        children: [
          { name: 'Bóng', ...box(2, 2, 6, 5), paint: RED, hidden: true },
          { name: 'Chữ', ...box(3, 3, 5, 4), paint: RED, opacity: 0.5, blendMode: 'multiply' },
        ],
      },
    ]);
    const [first, second] = [openPsd(bytes), openPsd(bytes)];
    expect(first).toMatchObject({ width: 20, height: 10, layerCount: 3, groupCount: 1 });
    const [back, group] = first.layers;
    expect(back).toMatchObject({ id: 0, name: 'Nền', kind: 'pixel' });
    expect(group).toMatchObject({ id: 1, name: 'Nút bấm', kind: 'group' });
    expect(group!.children).toMatchObject([
      { id: 2, name: 'Bóng', visible: false, box: { x: 2, y: 2, width: 4, height: 3 } },
      { id: 3, name: 'Chữ', visible: true, blend: 'multiply' },
    ]);
    expect(group!.children![1]!.opacity).toBeCloseTo(0.5, 2);
    expect(second.layers[1]!.children!.map(({ id }) => id)).toEqual([2, 3]);
  });

  it('knows which layers must not be moved', () => {
    const { layers } = openPsd(
      makePsd(4, 4, [
        { name: 'Background', ...box(0, 0, 4, 4), paint: RED, protected: { position: true } },
        { name: 'all', ...box(0, 0, 4, 4), paint: RED, protected: { all: true } },
        { name: 'colors', ...box(0, 0, 4, 4), paint: RED, protected: { transparency: true } },
        { name: 'free', ...box(0, 0, 4, 4), paint: RED },
      ]),
    );
    expect(layers.map(({ locked }) => locked)).toEqual([true, true, false, false]);
  });

  it('decodes the pixels of a layer that lies partly outside of the document', () => {
    const { layers } = openPsd(
      makePsd(4, 4, [
        { name: 'a', ...box(-2, -1, 2, 1), paint: (x, y) => [x * 10, y * 10, 7, 200] },
      ]),
    );
    expect(layers[0]!.box).toEqual({ x: -2, y: -1, width: 4, height: 2 });
    const pixels = layers[0]!.read()!;
    expect(pixels).toMatchObject({ width: 4, height: 2 });
    expect([...pixels.data.slice(-4)]).toEqual([30, 10, 7, 200]);
  });

  it('reads masks and what they do beyond their box', () => {
    const { layers } = openPsd(
      makePsd(8, 8, [
        {
          name: 'a',
          ...box(0, 0, 8, 8),
          paint: RED,
          mask: { ...box(2, 2, 4, 4), defaultColor: 255 },
          maskPaint: (x) => x * 100,
        },
      ]),
    );
    expect(layers[0]!.mask).toMatchObject({
      box: { x: 2, y: 2, width: 2, height: 2 },
      outside: 255,
    });
    expect([...layers[0]!.mask!.read()!]).toEqual([0, 100, 0, 100]);
  });

  it('ignores a mask that is switched off', () => {
    const mask = { ...box(0, 0, 2, 2), disabled: true };
    const { layers } = openPsd(
      makePsd(4, 4, [{ name: 'a', ...box(0, 0, 4, 4), paint: RED, mask, maskPaint: () => 0 }]),
    );
    expect(layers[0]!.mask).toBeUndefined();
  });

  it('says which effects are not drawn, and only for those that are on', () => {
    const px = (value: number) => ({ units: 'Pixels' as const, value });
    const color = { r: 0, g: 0, b: 0 };
    const layer = (effects: object) => ({ name: 'a', ...box(0, 0, 4, 4), paint: RED, effects });
    const { layers } = openPsd(
      makePsd(4, 4, [
        layer({ bevel: { enabled: true, size: px(2), highlightColor: color, shadowColor: color } }),
        layer({ innerShadow: [{ enabled: false, size: px(2), color }] }),
        layer({
          stroke: [{ enabled: true, size: px(2), position: 'outside', color, fillType: 'color' }],
        }),
      ]),
    );
    expect(layers.map(({ warnings }) => warnings)).toEqual([['bevel'], [], []]);
    expect(layers[2]!.effects!.strokes).toMatchObject([{ size: 2, position: 'outside' }]);
    expect(layers[1]!.effects).toBeUndefined();
  });

  it('warns about blend modes it draws as Normal', () => {
    const { layers } = openPsd(
      makePsd(4, 4, [{ name: 'a', ...box(0, 0, 4, 4), paint: RED, blendMode: 'vivid light' }]),
    );
    expect(layers[0]!.warnings).toEqual(['blend-mode']);
  });

  it('only gives the stored picture when Photoshop really stored one', () => {
    const layers = [{ name: 'a', ...box(0, 0, 4, 4), paint: RED }];
    expect(openPsd(makePsd(4, 4, layers)).readComposite()).toBeUndefined();
    const stored = openPsd(makePsd(4, 4, layers, { composite: [1, 2, 3, 255] })).readComposite()!;
    expect([...stored.data.slice(0, 4)]).toEqual([1, 2, 3, 255]);
  });

  it('turns a document without layers into one layer', () => {
    const source = openPsd(makeFlatPsd(4, 4, RED));
    expect(source).toMatchObject({ layerCount: 1, groupCount: 0 });
    expect([...source.layers[0]!.read()!.data.slice(0, 4)]).toEqual([...RED]);
  });

  it('gives the words of every text by the number of its layer, whatever its shape', () => {
    const at = { x: 2, y: 9, font: 'Inter' };
    const turned = makeText(4, 'Dọc', at);
    const bent = makeText(5, 'Uốn cong', at);
    const { layers } = openPsd(
      makePsd(40, 20, [
        { name: 'Nền', ...box(0, 0, 40, 20), paint: RED },
        {
          name: 'Nhóm',
          children: [
            makeText(3, 'Mở hộp quà\nNhận thưởng\u0003mỗi ngày', at),
            { ...turned, text: { ...turned.text!, orientation: 'vertical' } },
          ],
        },
        { ...bent, text: { ...bent.text!, warp: { style: 'arc', value: 50 } } },
        makeText(6, '', at, { name: 'Trống' }),
      ]),
    );
    expect(textsOf(layers)).toEqual({
      2: 'Mở hộp quà\nNhận thưởng\nmỗi ngày',
      3: 'Dọc',
      4: 'Uốn cong',
      5: '',
    });
  });

  it('turns every kind of line break into the one that other programs know', () => {
    expect(plainText('a\rb\r\nc\u0003d\ne\u2028f\r\rg')).toBe('a\nb\nc\nd\ne\nf\n\ng');
    expect(plainText('Ưu đãi 😀')).toBe('Ưu đãi 😀');
  });

  it('reads the large format as well', () => {
    const layers = [{ name: 'a', ...box(0, 0, 4, 4), paint: RED }];
    expect(openPsd(makePsd(4, 4, layers, { isLarge: true })).layerCount).toBe(1);
  });
});

describe('files that must not be read', () => {
  const good = makePsd(64, 64, [
    { name: 'a', ...box(0, 0, 64, 64), paint: (x, y) => [x * 4, y * 4, (x * y) % 255, 255] },
  ]);

  it('refuses a document that claims to be gigantic, before setting memory aside', () => {
    const before = process.memoryUsage().arrayBuffers;
    expect(() => openPsd(makeHeader(300_000, 300_000))).toThrow(/too large \(300000 × 300000/);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(1_000_000);
  });

  it.each([0.1, 0.3, 0.6, 0.9])('gives a reason for a file cut off at %f', (part) => {
    const cut = good.slice(0, Math.floor(good.length * part));
    const readAll = () => {
      const source = openPsd(cut);
      for (const layer of source.layers) layer.read();
      source.readComposite();
    };
    try {
      readAll();
    } catch (error) {
      expect(error).toBeInstanceOf(PsdError);
      return;
    }
    // Cut within the stored picture: the layers are still whole.
    expect(part).toBeGreaterThan(0.5);
  });

  it('refuses other files and color modes it cannot convert', () => {
    expect(() => openPsd(new Uint8Array(100))).toThrow('This is not a Photoshop file');
    expect(() => openPsd(makeHeader(10, 10, 9))).toThrow(/Lab documents are not supported/);
  });

  it('refuses a layer that claims to be larger than the memory allows', () => {
    const limits = { ...DEFAULT_LIMITS, memory: 250 * 1024 ** 2 };
    const wide = makePsd(10, 10, [{ name: 'Wide', ...box(0, 0, 4000, 1000), paint: RED }]);
    expect(() => openPsd(wide, limits)).toThrow(/Layer “Wide” is too large/);
  });

  it('refuses more layers than allowed', () => {
    const many = makePsd(
      4,
      4,
      Array.from({ length: 5 }, (_, n) => ({ name: `${n}` })),
    );
    expect(() => openPsd(many, { ...DEFAULT_LIMITS, layers: 4 })).toThrow(/more than 4 layers/);
  });
});
