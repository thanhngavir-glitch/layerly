import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { OverlayItem, RenderNode, RenderScope, Rgba, Viewport } from '@design-studio/renderer-api';
import { polygonPath, translateMatrix, type Rect } from '@design-studio/geometry';
import { drawImage, imageSize, loadCanvasKit, OverlayPainter, PictureLibrary, ScenePainter } from './index.js';

const SIZE = 100;
const RED: Rgba = [1, 0, 0, 1];
const GREEN: Rgba = [0, 1, 0, 1];
const BLUE: Rgba = [0, 0, 1, 1];
const view: Viewport = { x: 0, y: 0, zoom: 1, width: SIZE, height: SIZE };
const outline = (width: number, height: number) =>
  polygonPath([
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]);

let ck: any;
beforeAll(async () => {
  ck = await loadCanvasKit();
});

function rect(id: string, bounds: Rect, color: Rgba, more: Partial<RenderNode> = {}): RenderNode {
  const { x, y, width, height } = bounds;
  return {
    id,
    shape: { kind: 'RECT', width, height },
    path: outline(width, height),
    fills: [{ color }],
    transform: translateMatrix(x, y),
    bounds,
    paintBounds: bounds,
    scopes: [],
    ...more,
  };
}
function draw(paint: (canvas: any) => void, size = SIZE): (x: number, y: number) => number[] {
  const surface = ck.MakeSurface(size, size);
  paint(surface.getCanvas());
  surface.flush();
  const pixels = surface.getCanvas().readPixels(0, 0, {
    width: size,
    height: size,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  }) as Uint8Array;
  surface.dispose();
  return (x, y) => [...pixels.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
}
function drawScene(nodes: RenderNode[], viewport = view, size = SIZE) {
  const painter = new ScenePainter(ck);
  painter.apply({ upsert: nodes, remove: [], order: nodes.map((node) => node.id) });
  const at = draw((canvas) => painter.paint(canvas, viewport), size);
  return { painter, at };
}

describe('scene painter', () => {
  it('keeps the paint order of nodes that start far apart', () => {
    const front = rect('front', { x: 20, y: 20, width: 20, height: 20 }, GREEN);
    const back = rect('back', { x: -600, y: -600, width: 700, height: 700 }, RED);
    expect(drawScene([back, front]).at(30, 30)).toEqual([0, 255, 0, 255]);
    expect(drawScene([front, back]).at(30, 30)).toEqual([255, 0, 0, 255]);
  });
  it('places nodes with the camera, the zoom and the pixel ratio', () => {
    const node = rect('a', { x: 110, y: 110, width: 10, height: 10 }, RED);
    const viewport = { x: 100, y: 100, zoom: 2, width: 50, height: 50, pixelRatio: 2 };
    const { at } = drawScene([node], viewport);
    expect(at(41, 41)).toEqual([255, 0, 0, 255]);
    expect(at(78, 78)).toEqual([255, 0, 0, 255]);
    expect(at(38, 38)[3]).toBe(0);
    expect(at(82, 82)[3]).toBe(0);
  });
  it('clips with every scope and stops clipping afterwards', () => {
    const outer: RenderScope = { kind: 'clip', path: outline(50, 50), transform: translateMatrix(0, 0) };
    const inner: RenderScope = { kind: 'clip', path: outline(50, 50), transform: translateMatrix(30, 30) };
    const all = { x: 0, y: 0, width: 100, height: 100 };
    const { at } = drawScene([
      rect('clipped', all, RED, { scopes: [outer, inner] }),
      rect('free', { x: 80, y: 80, width: 10, height: 10 }, BLUE),
    ]);
    expect(at(40, 40)).toEqual([255, 0, 0, 255]);
    expect(at(10, 10)[3]).toBe(0);
    expect(at(60, 60)[3]).toBe(0);
    expect(at(85, 85)).toEqual([0, 0, 255, 255]);
  });
  it('fades a container as one picture, so overlapping children do not show through', () => {
    const faded: RenderScope = { kind: 'opacity', opacity: 0.5 };
    const { at } = drawScene([
      rect('a', { x: 0, y: 0, width: 60, height: 60 }, RED, { scopes: [faded] }),
      rect('b', { x: 30, y: 30, width: 60, height: 60 }, BLUE, { scopes: [faded] }),
    ]);
    const [r, , b, a] = at(45, 45);
    expect(r).toBe(0);
    expect(b).toBe(255);
    expect(a).toBeGreaterThan(120);
    expect(a).toBeLessThan(135);
  });
  it('updates, reorders and removes nodes after the first frame', () => {
    const a = rect('a', { x: 0, y: 0, width: 50, height: 50 }, RED);
    const b = rect('b', { x: 0, y: 0, width: 50, height: 50 }, GREEN);
    const { painter } = drawScene([a, b]);
    const pixel = () => draw((canvas) => painter.paint(canvas, view))(10, 10);
    painter.apply({ upsert: [{ ...b, fills: [{ color: BLUE }] }], remove: [] });
    expect(pixel()).toEqual([0, 0, 255, 255]);
    painter.apply({ upsert: [], remove: [], order: ['b', 'a'] });
    expect(pixel()).toEqual([255, 0, 0, 255]);
    painter.apply({ upsert: [], remove: ['a'], order: ['b'] });
    expect(pixel()).toEqual([0, 0, 255, 255]);
  });
  it('draws strokes inside, centred on or outside the outline', () => {
    const stroke = (align: 'INSIDE' | 'CENTER' | 'OUTSIDE') =>
      drawScene([
        rect('a', { x: 20, y: 20, width: 60, height: 60 }, RED, {
          fills: [],
          stroke: { paints: [{ color: RED }], width: 10, align, cap: 'BUTT', join: 'MITER', dash: [] },
        }),
      ]).at;
    const painted = (at: (x: number, y: number) => number[]) =>
      [12, 17, 22, 27].map((x) => at(x, 50)[3]! > 0);
    expect(painted(stroke('INSIDE'))).toEqual([false, false, true, true]);
    expect(painted(stroke('CENTER'))).toEqual([false, true, true, false]);
    expect(painted(stroke('OUTSIDE'))).toEqual([true, true, false, false]);
  });
  it('still shows tiny shapes when the view is zoomed far out', () => {
    const node = rect('a', { x: 300, y: 300, width: 15, height: 15 }, RED);
    const { at } = drawScene([node], { ...view, zoom: 0.1 });
    expect(at(30, 30)[3]).toBeGreaterThan(0);
  });
});

describe('image fills', () => {
  /** Left half red, right half blue. `MakeImageFromCanvasImageSource` needs a browser, so it is given a ready image. */
  const halves = () => {
    const [width, height] = [40, 20];
    const pixels = new Uint8Array(width * height * 4);
    for (let at = 0; at < width * height; at += 1)
      pixels.set(at % width < width / 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], at * 4);
    return ck.MakeImage(
      { width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB },
      pixels,
      width * 4,
    );
  };
  const library = (load: () => Promise<any>, onLoaded: (hash: string) => void = () => {}) =>
    libraryOf(halves, load, onLoaded);
  const libraryOf = (
    make: () => any,
    load: () => Promise<any>,
    onLoaded: (hash: string) => void = () => {},
  ) => {
    const read = { MakeImageFromCanvasImageSource: { value: make } };
    return new PictureLibrary(Object.create(ck, read), load, onLoaded);
  };
  const loaded = () => Promise.resolve({ source: {}, width: 40, height: 20 });
  const all = { x: 0, y: 0, width: 100, height: 100 };
  const pictured = (image: object) =>
    rect('a', all, BLUE, {
      fills: [{ color: GREEN, image: { hash: 'h', box: { width: 100, height: 100 }, mode: 'FILL', ...image } }],
    });
  async function drawPicture(image: object) {
    const pictures = library(loaded);
    await pictures.ready(['h']);
    const painter = new ScenePainter(ck, pictures);
    painter.apply({ upsert: [pictured(image)], remove: [], order: ['a'] });
    return draw((canvas) => painter.paint(canvas, view));
  }

  it('covers the layer when filling and leaves space when fitting', async () => {
    const fill = await drawPicture({ mode: 'FILL' });
    expect(fill(10, 5)).toEqual([255, 0, 0, 255]);
    expect(fill(90, 95)).toEqual([0, 0, 255, 255]);
    const fit = await drawPicture({ mode: 'FIT' });
    expect(fit(10, 50)).toEqual([255, 0, 0, 255]);
    expect(fit(10, 10)[3]).toBe(0);
  });
  it('repeats tiles and shows the chosen part of a crop', async () => {
    const tile = await drawPicture({ mode: 'TILE', scale: 1 });
    expect([10, 30, 50, 70].map((x) => tile(x, 50)[0])).toEqual([255, 0, 255, 0]);
    const crop = await drawPicture({ mode: 'CROP', transform: [0.5, 0, 0, 1, 0.5, 0] });
    expect(crop(5, 50)).toEqual([0, 0, 255, 255]);
  });
  it('knows where a picture is transparent once it has arrived, however large it is', async () => {
    const [width, height] = [1600, 800];
    /** A clear hole in the middle, with one thin line across. */
    const frame = () => {
      const pixels = new Uint8Array(width * height * 4);
      for (let at = 0; at < width * height; at += 1) {
        const [x, y] = [at % width, Math.floor(at / width)];
        const isHole = x >= 200 && x < 1400 && y >= 200 && y < 600 && y !== 400;
        pixels.set([255, 0, 0, isHole ? 0 : 255], at * 4);
      }
      const { RGBA_8888: colorType } = ck.ColorType;
      const info = { alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB };
      return ck.MakeImage({ ...{ width, height, colorType }, ...info }, pixels, width * 4);
    };
    // The picture was made smaller for drawing, as very large ones are.
    const stored = { source: {}, width: width * 2, height: height * 2 };
    const pictures = libraryOf(frame, () => Promise.resolve(stored));
    expect(pictures.alphaOf('h')).toBeUndefined();
    await pictures.ready(['h']);
    const alpha = pictures.alphaOf('h')!;
    expect(alpha).toMatchObject({ width: width * 2, height: height * 2 });
    expect([alpha.at(100, 100), alpha.at(3199, 1599)]).toEqual([1, 1]);
    expect([alpha.at(1000, 600), alpha.at(2700, 1100)]).toEqual([0, 0]);
    expect(alpha.at(1600, 801)).toBeGreaterThan(0.1);
    pictures.dispose();
    expect(pictures.alphaOf('h')).toBeUndefined();
  });
  it('does not load a picture only to know where it is transparent', () => {
    let loads = 0;
    const pictures = library(() => ((loads += 1), loaded()));
    expect(pictures.alphaOf('h')).toBeUndefined();
    expect(loads).toBe(0);
  });
  it('is grey until the picture arrives and then shows it', async () => {
    let arrive: (value: object) => void = () => {};
    const seen: string[] = [];
    const pictures = library(() => new Promise((resolve) => (arrive = resolve)), (hash) => seen.push(hash));
    const painter = new ScenePainter(ck, pictures);
    painter.apply({ upsert: [pictured({})], remove: [], order: ['a'] });
    const at = draw((canvas) => painter.paint(canvas, view))(10, 10);
    expect(at[0]).toBe(at[2]);
    expect(at[3]).toBeGreaterThan(0);
    const ready = pictures.ready(['h']);
    arrive({ source: {}, width: 40, height: 20 });
    await ready;
    expect(seen).toEqual(['h']);
    painter.pictureChanged('h');
    expect(draw((canvas) => painter.paint(canvas, view))(10, 10)).toEqual([255, 0, 0, 255]);
  });
});

describe('overlay painter', () => {
  const font = (subset: string, weight: number) => {
    const file = resolve(
      import.meta.dirname,
      `../../../../apps/web/src/styles/fonts/inter-${subset}-${weight}-normal.woff2`,
    );
    return new Uint8Array(readFileSync(file)).buffer;
  };
  const subsets = ['latin', 'latin-ext', 'vietnamese'];
  const painter = () =>
    new OverlayPainter(ck, {
      regular: subsets.map((subset) => font(subset, 500)),
      bold: subsets.map((subset) => font(subset, 600)),
    });
  const drawOverlay = (items: OverlayItem[]) => draw((canvas) => painter().paint(canvas, items, 1));
  const inked = (at: (x: number, y: number) => number[], area: Rect) => {
    let count = 0;
    for (let y = area.y; y < area.y + area.height; y += 1)
      for (let x = area.x; x < area.x + area.width; x += 1) if (at(x, y)[3]! > 40) count += 1;
    return count;
  };

  it('writes a frame name, Vietnamese letters included', () => {
    const at = drawOverlay([
      { kind: 'label', text: 'Trạm Đặng', position: { x: 4, y: 4 }, color: RED },
    ]);
    expect(inked(at, { x: 4, y: 4, width: 60, height: 16 })).toBeGreaterThan(80);
    expect(inked(at, { x: 0, y: 40, width: 100, height: 50 })).toBe(0);
  });
  it('shortens a name that does not fit', () => {
    const { labels } = painter();
    const short = labels.fit('A very long frame name', 50);
    expect(short.endsWith('…')).toBe(true);
    expect(labels.measure(short)).toBeLessThanOrEqual(50);
  });
  it('draws a sharp one pixel outline and white handles', () => {
    const at = drawOverlay([
      {
        kind: 'outline',
        points: [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }],
        color: BLUE,
      },
      { kind: 'handle', center: { x: 20, y: 20 }, size: 8, color: BLUE },
    ]);
    expect(at(50, 20)).toEqual([0, 0, 255, 255]);
    expect(at(50, 19)[3]).toBe(0);
    expect(at(50, 21)[3]).toBe(0);
    expect(at(20, 20)).toEqual([255, 255, 255, 255]);
  });
  it('draws a cursor in its colour with a name tag', () => {
    const at = drawOverlay([
      { kind: 'cursor', position: { x: 10, y: 10 }, color: RED, textColor: [1, 1, 1, 1], label: 'Vy' },
    ]);
    expect(at(15, 16)).toEqual([255, 0, 0, 255]);
    expect(at(26, 36)).toEqual([255, 0, 0, 255]);
  });
});

describe('drawing layers for a file', () => {
  const area = { x: 10, y: 10, width: 20, height: 10 };
  const nodes = [rect('a', { x: 10, y: 10, width: 10, height: 10 }, RED)];
  const read = (bytes: Uint8Array, size: { width: number; height: number }) => {
    const image = ck.MakeImageFromEncoded(bytes);
    expect([image.width(), image.height()]).toEqual([size.width, size.height]);
    const pixels = image.readPixels(0, 0, {
      ...size,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    }) as Uint8Array;
    image.delete();
    return (x: number, y: number) => [...pixels.slice((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)];
  };

  it('is see-through around the layers', () => {
    const at = read(drawImage(ck, { nodes, area, scale: 2 }), { width: 40, height: 20 });
    expect(at(5, 5)).toEqual([255, 0, 0, 255]);
    expect(at(30, 5)[3]).toBe(0);
  });
  it('can put white around the layers', () => {
    const at = read(drawImage(ck, { nodes, area, scale: 1, opaque: true }), { width: 20, height: 10 });
    expect(at(17, 5)).toEqual([255, 255, 255, 255]);
    expect(at(3, 5)).toEqual([255, 0, 0, 255]);
  });
  it('has no extra pixels for a size that is only off by rounding', () => {
    const size = (width: number, scale: number) => imageSize({ area: { ...area, width }, scale }).width;
    expect([size(20.000001, 1), size(20.4, 1), size(0.2, 0.5), size(15, 0.5)]).toEqual([20, 21, 1, 8]);
  });
  it('refuses images that no memory can hold', () => {
    const huge = { ...area, width: 9000 };
    expect(() => drawImage(ck, { nodes, area: huge, scale: 4 })).toThrow(/too large/);
  });
});

describe('an instance', () => {
  const inside: RenderScope = { kind: 'clip', path: outline(30, 30), transform: translateMatrix(0, 0) };
  const parts = [
    rect('', { x: 0, y: 0, width: 30, height: 30 }, RED),
    rect('dot', { x: 20, y: 20, width: 40, height: 10 }, GREEN, { scopes: [inside] }),
  ];
  const instance = (id: string, x: number): RenderNode => ({
    id,
    transform: translateMatrix(x, 10),
    bounds: { x, y: 10, width: 30, height: 30 },
    paintBounds: { x, y: 10, width: 60, height: 30 },
    scopes: [],
    content: parts,
  });

  it('is painted as its layers, each time in its own place', () => {
    const { at } = drawScene([instance('a', 0), instance('b', 50)]);
    for (const x of [0, 50]) {
      expect(at(x + 5, 15)).toEqual([255, 0, 0, 255]);
      expect(at(x + 25, 35)).toEqual([0, 255, 0, 255]);
      expect(at(x + 35, 35)).toEqual([0, 0, 0, 0]);
    }
  });

  it('is painted again when a layer inside uses a picture or font that arrives', () => {
    const picture = { ...parts[1]!, fills: [{ color: GREEN, image: { hash: 'h', mode: 'FILL', box: { width: 40, height: 10 } } as const }] };
    const { painter } = drawScene([{ ...instance('a', 0), content: [parts[0]!, picture] }]);
    expect([...painter.pictureHashes()]).toEqual(['h']);
  });

  it('counts as all of its layers when the page is cut into parts that are painted again', () => {
    const many = Array.from({ length: 150 }, (_, index) => rect(`p${index}`, { x: 0, y: 0, width: 1, height: 1 }, BLUE));
    const nodes = Array.from({ length: 8 }, (_, index) => ({ ...instance(`i${index}`, 0), content: many }));
    const painter = new ScenePainter(ck);
    painter.apply({ upsert: nodes, remove: [], order: nodes.map(({ id }) => id) });
    expect((painter as unknown as { chunks: { ids: string[] }[] }).chunks.map(({ ids }) => ids.length)).toEqual([2, 2, 2, 2]);
    painter.dispose();
  });
});
