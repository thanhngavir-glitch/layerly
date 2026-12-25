import { beforeAll, describe, expect, it } from 'vitest';
import type { Pixels, PsdManifest, PsdNode } from '@design-studio/psd-io';
import { openPsd } from '@design-studio/psd-io/read';
import { makePsd, type MadeLayer } from '@design-studio/psd-io/samples';
import { composeArea, composeNode, convertPsd, toImage, type Composed } from './index.js';
import { loadCanvasKit } from './node.js';

let ck: any;
beforeAll(async () => {
  ck = await loadCanvasKit();
});

type Rgba = [number, number, number, number];
const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});
const px = (value: number) => ({ units: 'Pixels' as const, value });
const rgb = (r: number, g: number, b: number) => ({ r, g, b });

/** Converts a made document the way the server does, with the pictures kept in memory. */
async function open(layers: MadeLayer[], width = 10, height = 10) {
  const pictures = new Map<string, Pixels>();
  const manifest = await convertPsd(ck, openPsd(makePsd(width, height, layers)), {
    store: async (pixels) => {
      const hash = String(pictures.size);
      pictures.set(hash, pixels);
      return { hash, bytes: pixels.data.length };
    },
  });
  const images = new Map([...pictures].map(([hash, pixels]) => [hash, toImage(ck, pixels)]));
  const options = {
    image: ({ hash }: { hash: string }) => images.get(hash),
    isVisible: (node: PsdNode) => node.visible,
  };
  const all = composeArea(ck, manifest.children, { x: 0, y: 0, width, height }, options);
  return { manifest, pictures, options, all };
}

function at(pixels: Composed | undefined, x: number, y: number): number[] {
  if (!pixels) return [0, 0, 0, 0];
  const start = ((y - pixels.y) * pixels.width + x - pixels.x) * 4;
  return [...pixels.data.slice(start, start + 4)];
}

function expectNear(actual: number[], expected: number[], within = 2): void {
  actual.forEach((value, channel) =>
    expect(
      Math.abs(value - expected[channel]!),
      `${actual} is not ${expected}`,
    ).toBeLessThanOrEqual(within),
  );
}

const first = ({ children }: PsdManifest) => children[0]!;

describe('the picture of a layer', () => {
  it('is cut to what can be seen and keeps its place', async () => {
    const { manifest } = await open([
      { name: 'a', ...box(1, 1, 9, 9), paint: (x, y) => (x === 2 && y === 3 ? RED : [0, 0, 0, 0]) },
    ]);
    expect(first(manifest).picture).toMatchObject({ x: 3, y: 4, width: 1, height: 1 });
    expect(first(manifest).frame).toEqual({ x: 1, y: 1, width: 8, height: 8 });
  });

  it('keeps the exact colors of nearly transparent pixels', async () => {
    const { pictures } = await open([{ name: 'a', ...box(0, 0, 1, 1), paint: [201, 103, 7, 3] }]);
    expect([...pictures.get('0')!.data]).toEqual([201, 103, 7, 3]);
  });

  it('is missing when nothing can be seen, and the frame stays', async () => {
    const { manifest } = await open([{ name: 'a', ...box(1, 1, 3, 3), paint: [9, 9, 9, 0] }]);
    expect(first(manifest).picture).toBeUndefined();
    expect(first(manifest).frame).toEqual({ x: 1, y: 1, width: 2, height: 2 });
  });

  it('keeps pixels that lie outside of the document', async () => {
    const { manifest } = await open([{ name: 'a', ...box(-5, 0, 2, 2), paint: RED }]);
    expect(first(manifest).picture).toMatchObject({ x: -5, width: 7 });
  });

  it('has the mask and the opacity in it', async () => {
    const { pictures } = await open([
      {
        name: 'a',
        ...box(0, 0, 2, 1),
        paint: RED,
        opacity: 128 / 255,
        mask: { ...box(0, 0, 1, 1), defaultColor: 255 },
        maskPaint: () => 128,
      },
    ]);
    const { data } = pictures.get('0')!;
    expectNear([data[3]!, data[7]!], [64, 128], 1);
  });

  it('says whether the layer is locked', async () => {
    const { manifest } = await open([
      { name: 'a', ...box(0, 0, 2, 2), paint: RED, protected: { position: true } },
      { name: 'b', ...box(0, 0, 2, 2), paint: RED },
    ]);
    expect(manifest.children.map(({ locked }) => locked)).toEqual([true, undefined]);
  });

  it('is drawn for hidden layers too', async () => {
    const { manifest, all } = await open([
      { name: 'a', ...box(0, 0, 2, 2), paint: RED, hidden: true },
    ]);
    expect(first(manifest).picture).toBeDefined();
    expect(all).toBeUndefined();
  });
});

describe('effects', () => {
  const stroke = (position: 'inside' | 'center' | 'outside', size: number) => ({
    stroke: [
      {
        enabled: true,
        size: px(size),
        position,
        fillType: 'color' as const,
        color: rgb(0, 0, 255),
        opacity: 1,
      },
    ],
  });
  const square = { name: 'a', ...box(4, 4, 8, 8), paint: RED };

  it('puts an outside stroke around the layer and makes the picture larger', async () => {
    const { manifest, all } = await open([{ ...square, effects: stroke('outside', 2) }], 12, 12);
    expect(first(manifest).picture).toMatchObject({ x: 2, y: 2, width: 8, height: 8 });
    expect(at(all, 3, 6)).toEqual(BLUE);
    expect(at(all, 4, 6)).toEqual(RED);
  });

  it('puts an inside stroke into the layer', async () => {
    const { manifest, all } = await open([{ ...square, effects: stroke('inside', 1) }], 12, 12);
    expect(first(manifest).picture).toMatchObject({ x: 4, y: 4, width: 4, height: 4 });
    expect([at(all, 4, 6), at(all, 5, 6)]).toEqual([BLUE, RED]);
  });

  it('covers the layer with a color but keeps its outline', async () => {
    const effects = { solidFill: [{ enabled: true, color: rgb(0, 255, 0), opacity: 1 }] };
    const { all } = await open([{ ...square, paint: [255, 0, 0, 100], effects }]);
    expectNear(at(all, 5, 5), [0, 255, 0, 100]);
    expect(at(all, 3, 5)[3]).toBe(0);
  });

  it('throws the shadow away from the light', async () => {
    const effects = {
      dropShadow: [
        {
          enabled: true,
          size: px(0),
          distance: px(2),
          angle: 90,
          useGlobalLight: false,
          color: rgb(0, 0, 0),
          opacity: 1,
        },
      ],
    };
    const { all } = await open([{ ...square, effects }], 12, 12);
    expect(at(all, 5, 9)).toEqual([0, 0, 0, 255]);
    expect(at(all, 5, 3)[3]).toBe(0);
    expect(at(all, 5, 7)).toEqual(RED);
  });

  it('does not show the shadow through a layer without fill', async () => {
    const effects = {
      dropShadow: [
        {
          enabled: true,
          size: px(0),
          distance: px(2),
          angle: 90,
          useGlobalLight: false,
          color: rgb(0, 0, 0),
          opacity: 1,
          layerConceals: true,
        },
      ],
    };
    const { all } = await open([{ ...square, effects, fillOpacity: 0 }], 12, 12);
    expect(at(all, 5, 9)).toEqual([0, 0, 0, 255]);
    expect(at(all, 5, 7)[3]).toBe(0);
  });

  it('runs a gradient from bottom to top at 90 degrees', async () => {
    const effects = {
      gradientOverlay: [
        {
          enabled: true,
          opacity: 1,
          angle: 90,
          type: 'linear' as const,
          gradient: {
            type: 'solid' as const,
            name: '',
            smoothness: 0,
            colorStops: [
              { location: 0, midpoint: 0.5, color: rgb(0, 0, 0) },
              { location: 1, midpoint: 0.5, color: rgb(255, 255, 255) },
            ],
            opacityStops: [{ location: 0, midpoint: 0.5, opacity: 1 }],
          },
        },
      ],
    };
    const { all } = await open([{ ...square, ...box(0, 0, 4, 10), effects }]);
    expect(at(all, 1, 0)[0]).toBeGreaterThan(235);
    expect(at(all, 1, 9)[0]).toBeLessThan(20);
  });

  it('hides effects as well when the mask is meant for them', async () => {
    const layer = {
      ...square,
      effects: stroke('outside', 2),
      mask: { ...box(4, 0, 12, 12), defaultColor: 0 },
      maskPaint: () => 255,
    };
    const shaped = await open([layer], 12, 12);
    const hidden = await open([{ ...layer, layerMaskAsGlobalMask: true }], 12, 12);
    expect(at(shaped.all, 3, 6)).toEqual(BLUE);
    expect(at(hidden.all, 3, 6)[3]).toBe(0);
  });
});

describe('putting layers together', () => {
  const full = box(0, 0, 10, 10);

  it('stacks them from back to front', async () => {
    const { all } = await open([
      { name: 'back', ...full, paint: RED },
      { name: 'front', ...box(5, 0, 10, 10), paint: GREEN },
    ]);
    expect([at(all, 1, 1), at(all, 6, 1)]).toEqual([RED, GREEN]);
  });

  it('applies the opacity of a group once, not to every layer in it', async () => {
    const { all } = await open([
      {
        name: 'group',
        opacity: 128 / 255,
        blendMode: 'normal',
        children: [
          { name: 'a', ...full, paint: RED },
          { name: 'b', ...full, paint: GREEN },
        ],
      },
    ]);
    expectNear(at(all, 5, 5), [0, 255, 0, 128], 1);
  });

  it('lets a group that passes through blend with what is below it', async () => {
    const layers = (blendMode: 'pass through' | 'normal'): MadeLayer[] => [
      { name: 'back', ...full, paint: [200, 100, 50, 255] },
      {
        name: 'group',
        blendMode,
        children: [{ name: 'a', ...full, paint: [128, 128, 128, 255], blendMode: 'multiply' }],
      },
    ];
    expectNear(at((await open(layers('pass through'))).all, 5, 5), [100, 50, 25, 255]);
    expectNear(at((await open(layers('normal'))).all, 5, 5), [128, 128, 128, 255]);
  });

  it('applies the mask of a group to everything in it', async () => {
    const { all } = await open([
      {
        name: 'group',
        mask: { ...box(0, 0, 5, 10), defaultColor: 0 },
        maskPaint: () => 128,
        children: [{ name: 'a', ...full, paint: RED }],
      },
    ]);
    expectNear(at(all, 2, 2), [255, 0, 0, 128], 1);
    expect(at(all, 7, 2)[3]).toBe(0);
  });

  it('says so when a masked group cannot let its layers blend with the backdrop', async () => {
    const { manifest } = await open([
      {
        name: 'group',
        blendMode: 'pass through',
        opacity: 0.5,
        children: [{ name: 'a', ...full, paint: RED, blendMode: 'multiply' }],
      },
    ]);
    expect(first(manifest).warnings).toEqual(['pass-through']);
  });

  it('shows clipped layers only where the base is', async () => {
    const { all } = await open([
      { name: 'base', ...box(2, 2, 5, 5), paint: RED },
      { name: 'clipped', ...full, paint: GREEN, clipping: true },
    ]);
    expect(at(all, 3, 3)).toEqual(GREEN);
    expect(at(all, 7, 7)[3]).toBe(0);
  });

  it('keeps the soft edge of the base under a clipped layer', async () => {
    const { all } = await open([
      { name: 'base', ...full, paint: [255, 0, 0, 100] },
      { name: 'clipped', ...full, paint: GREEN, clipping: true },
    ]);
    expectNear(at(all, 3, 3), [0, 255, 0, 100]);
  });

  it('does not let clipped layers cover the stroke of the base', async () => {
    const effects = {
      stroke: [
        {
          enabled: true,
          size: px(1),
          position: 'outside' as const,
          fillType: 'color' as const,
          color: rgb(0, 0, 255),
          opacity: 1,
        },
      ],
    };
    const { all } = await open([
      { name: 'base', ...box(2, 2, 6, 6), paint: RED, effects },
      { name: 'clipped', ...full, paint: GREEN, clipping: true },
    ]);
    expectNear(at(all, 1, 3), BLUE);
    expectNear(at(all, 3, 3), GREEN);
  });

  it('hides clipped layers together with their base', async () => {
    const { all } = await open([
      { name: 'base', ...full, paint: RED, hidden: true },
      { name: 'clipped', ...full, paint: GREEN, clipping: true },
    ]);
    expect(all).toBeUndefined();
  });
});

describe('text on a background', () => {
  // White letters with half covered pixels on black. Photoshop makes them lighter than 128.
  const letters = (isText: boolean): MadeLayer[] => [
    { name: 'back', ...box(0, 0, 10, 10), paint: [0, 0, 0, 255] },
    {
      name: 'letters',
      ...box(0, 0, 10, 10),
      paint: [255, 255, 255, 128],
      ...(isText && { text: { text: 'a' } }),
    },
  ];

  it('mixes the soft edges of letters as Photoshop does', async () => {
    const { manifest, all } = await open(letters(true));
    expect(manifest.children[1]).toMatchObject({ kind: 'text', blendsAsText: true });
    // (128 / 255) ^ 1.45 as light, written in sRGB.
    expectNear(at(all, 5, 5), [163, 163, 163, 255], 1);
  });

  it('leaves other layers alone', async () => {
    expectNear(at((await open(letters(false))).all, 5, 5), [128, 128, 128, 255]);
  });

  it('does not change the letters when nothing is below them', async () => {
    const { manifest, options } = await open(letters(true));
    expect(at(composeNode(ck, manifest.children[1]!, options), 5, 5)).toEqual([255, 255, 255, 128]);
  });
});

describe('one layer or group on its own', () => {
  const layers: MadeLayer[] = [
    { name: 'back', ...box(0, 0, 10, 10), paint: RED },
    {
      name: 'group',
      hidden: true,
      children: [
        { name: 'a', ...box(2, 2, 4, 4), paint: GREEN, blendMode: 'multiply' },
        { name: 'b', ...box(-3, 6, 12, 8), paint: (x) => (x < 14 ? BLUE : [0, 0, 0, 0]) },
        { name: 'c', ...box(0, 0, 10, 10), paint: RED, hidden: true },
      ],
    },
  ];

  it('is drawn without what is below, even when it is hidden, and without cutting it off', async () => {
    const { manifest, options } = await open(layers);
    const group = composeNode(ck, manifest.children[1]!, options)!;
    expect(group).toMatchObject({ x: -3, y: 2, width: 14, height: 6 });
    expect(at(group, 2, 2)).toEqual(GREEN);
    expect(at(group, 0, 3)[3]).toBe(0);
  });

  it('keeps the whole frame when it is not trimmed', async () => {
    const { manifest, options } = await open(layers);
    const group = composeNode(ck, manifest.children[1]!, options, { trim: false })!;
    expect(group).toMatchObject({ x: -3, y: 2, width: 15, height: 6 });
  });

  it('follows the visibility it is given', async () => {
    const { manifest, options } = await open(layers);
    const isVisible = (node: PsdNode) => node.name === 'c';
    expect(composeNode(ck, manifest.children[1]!, { ...options, isVisible })).toMatchObject({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    expect(
      composeNode(ck, manifest.children[1]!, { ...options, isVisible: () => false }),
    ).toBeUndefined();
  });

  it('gives an area of the document in exactly its size', async () => {
    const { manifest, options } = await open(layers);
    const area = { x: 1, y: 2, width: 7, height: 3 };
    expect(composeArea(ck, manifest.children, area, options)).toMatchObject(area);
  });
});
