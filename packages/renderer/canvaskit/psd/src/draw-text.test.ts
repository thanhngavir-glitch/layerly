import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Pixels } from '@design-studio/psd-io';
import type { TextLayer } from '@design-studio/psd-io/save';
import type { TextBlock, TextLook } from '@design-studio/renderer-api';
import { ParagraphShaper } from '@design-studio/renderer-canvaskit';
import { bundledFontName, convertText, drawText, missingFonts, transformPixels } from './index.js';
import { loadCanvasKit } from './node.js';

const fonts = resolve(import.meta.dirname, '../../../../../apps/web/public/fonts');
const FAMILIES = { Inter: 'inter', 'Be Vietnam Pro': 'be-vietnam-pro', 'Noto Sans': 'noto-sans' };
const read = async (url: string) => new Uint8Array(readFileSync(url)).buffer;

let ck: any;
/** Knows fonts the way the design file names them. */
let painter: ParagraphShaper;
/** Knows the same fonts by their PostScript names, the way a PSD does. */
let byName: ParagraphShaper;
beforeAll(async () => {
  ck = await loadCanvasKit();
  const sources = Object.entries(FAMILIES).flatMap(([family, folder]) =>
    [400, 700].map((weight) => ({ family, weight, url: `${fonts}/${folder}/${weight}.ttf` })),
  );
  const named = sources.map(({ family, weight, url }) => ({
    ...{ family: bundledFontName(family, weight), weight: 400, url },
  }));
  painter = new ParagraphShaper(ck, { sources, fallbacks: ['Inter'] }, read, () => {});
  byName = new ParagraphShaper(ck, { sources: named, fallbacks: [] }, read, () => {});
});

const look = (more: Partial<TextLook> = {}): TextLook => ({
  ...{ fontFamily: 'Inter', fontWeight: 400, fontSize: 24, lineHeight: 1.25, letterSpacing: 0 },
  ...{ color: [0, 0, 0, 1], ...more },
});
const block = (
  text: string,
  more: Partial<TextBlock> = {},
  own: Partial<TextLook> = {},
): TextBlock => ({
  ...{ text, runs: [{ length: text.length, look: look(own) }], align: 'LEFT' },
  ...{ verticalAlign: 'TOP', wraps: false, box: { width: 1, height: 1 }, ...more },
});
const convert = async (text: TextBlock, x = 10, y = 20) =>
  (await convertText(ck, painter, { block: text, matrix: [1, 0, 0, 1, x, y] }))!;
const coverage = ({ data }: Pixels) => {
  let all = 0;
  for (let at = 3; at < data.length; at += 4) all += data[at]! / 255;
  return all;
};

/** The name that a font file gives itself for PostScript. */
function postScriptName(path: string): string | undefined {
  const file = readFileSync(path);
  const tables = Array.from({ length: file.readUInt16BE(4) }, (_, index) => 12 + index * 16);
  const table = file.readUInt32BE(
    tables.find((at) => file.toString('latin1', at, at + 4) === 'name')! + 8,
  );
  const texts = table + file.readUInt16BE(table + 4);
  for (let index = 0; index < file.readUInt16BE(table + 2); index += 1) {
    const at = table + 6 + index * 12;
    if (file.readUInt16BE(at) !== 3 || file.readUInt16BE(at + 6) !== 6) continue;
    const from = texts + file.readUInt16BE(at + 10);
    const bytes = Buffer.from(file.subarray(from, from + file.readUInt16BE(at + 8)));
    return bytes.swap16().toString('utf16le');
  }
  return undefined;
}

describe('the names of the fonts that come with the app', () => {
  const files = Object.entries(FAMILIES).flatMap(([family, folder]) =>
    (folder === 'noto-sans' ? [400, 500, 600, 700] : [300, 400, 500, 600, 700, 800, 900]).map(
      (weight) => ({ family, weight, path: `${fonts}/${folder}/${weight}.ttf` }),
    ),
  );
  it.each(files)('$family $weight is called what its file says', ({ family, weight, path }) => {
    expect(bundledFontName(family, weight)).toBe(postScriptName(path));
  });
});

describe('a text of a design file', () => {
  it('hangs on its first line in Photoshop', async () => {
    const { layer, frames, pixels } = await convert(block('Chữ mới'));
    expect(layer).toMatchObject({ text: 'Chữ mới', align: 'LEFT' });
    expect(layer.runs).toMatchObject([
      { length: 7, font: 'Inter-Regular', size: 24, leading: 30, tracking: 0 },
    ]);
    expect(layer.matrix[4]).toBe(10);
    // The letters stand on the line, and only the hook below the text is under it.
    expect(layer.matrix[5]).toBeGreaterThan(pixels.y + 15);
    expect(frames.ink.top).toBeLessThan(-15);
    expect(frames.bounds.left).toBe(0);
  });

  it('keeps its styles, with letter spacing in thousandths of the size', async () => {
    const text = 'Đậm nhạt';
    const runs = [
      { length: 3, look: look({ fontWeight: 700, color: [1, 0, 0, 1] }) },
      { length: 5, look: look({ fontFamily: 'Be Vietnam Pro', fontSize: 20, letterSpacing: 1 }) },
    ];
    const { layer } = await convert(block(text, { runs }));
    expect(layer.runs).toMatchObject([
      { length: 3, font: 'Inter-Bold', color: [1, 0, 0, 1] },
      { length: 5, font: 'BeVietnamPro-Regular', size: 20, tracking: 50 },
    ]);
  });

  it.each([
    ['LEFT', 0],
    ['CENTER', 100],
    ['RIGHT', 200],
  ] as const)('starts where its alignment says: %s', async (align, by) => {
    const { layer } = await convert(
      block('Một\nhai ba', { align, box: { width: 200, height: 80 } }),
    );
    expect(layer.matrix[4]).toBe(10 + by);
  });

  it('has a box when the design file breaks its lines', async () => {
    const wraps = { wraps: true, box: { width: 120, height: 100 } };
    const { layer } = await convert(block('Một đoạn văn trong khung', wraps));
    expect(layer.box).toMatchObject({ left: 0, top: 0, right: 120 });
  });

  it('has no letter spacing at the ends of a line', async () => {
    const wide = { letterSpacing: 6 };
    const box = { width: 200, height: 40 };
    // The web has half of it before the first letter, or all of it behind the last one.
    for (const [align, side, wraps, moved] of [
      ['LEFT', 'left', false, 3],
      ['LEFT', 'left', true, 3],
      ['RIGHT', 'right', false, -6],
    ] as const) {
      const own = await convert(block('nnnn', { align, box, wraps }));
      const spaced = await convert(block('nnnn', { align, box, wraps }, wide));
      expect(spaced.layer.matrix[4] - own.layer.matrix[4]).toBeCloseTo(moved, 1);
      expect(spaced.frames.ink[side]).toBeCloseTo(own.frames.ink[side], 1);
      if (wraps) continue;
      const width = ({ frames: { bounds } }: typeof own) => bounds.right - bounds.left;
      expect(width(spaced)).toBeCloseTo(width(own) + 3 * 6, 1);
    }
  });

  it('is drawn the same from what is written into the PSD', async () => {
    for (const each of [
      block('Tiếng Việt: ặ ẫ ữ ỹ'),
      block('Căn giữa\nhai dòng', { align: 'CENTER' }),
      block('Một đoạn văn trong khung', { wraps: true, box: { width: 120, height: 100 } }),
      block('Giãn chữ', {}, { letterSpacing: 3 }),
      block('Căn giữa\nvà giãn chữ', { align: 'CENTER' }, { letterSpacing: 3 }),
      block('Bên phải', { align: 'RIGHT' }, { letterSpacing: 3 }),
    ]) {
      const { layer, pixels } = await convert(each);
      const again = (await drawText(ck, byName, layer))!.pixels;
      const { x, y, width, height } = pixels;
      expect(again).toMatchObject({ x, y, width, height });
      const off = again.data.filter((value, at) => Math.abs(value - pixels.data[at]!) > 8);
      expect(off.length / pixels.data.length).toBeLessThan(0.01);
    }
  });

  it('covers as much in every color', async () => {
    const colors: TextLook['color'][] = [
      [0, 0, 0, 1],
      [1, 1, 1, 1],
      [0.9, 0.1, 0.1, 1],
    ];
    const drawn = await Promise.all(
      colors.map(async (color) => (await convert(block('Chữ mới', {}, { color }))).pixels),
    );
    const [dark, ...others] = drawn.map(coverage);
    for (const other of others) expect(other).toBeCloseTo(dark!, 5);
    const white = drawn[1]!.data;
    const middle = white.findIndex((value, at) => at % 4 === 3 && value === 255) - 3;
    expect([...white.slice(middle, middle + 4)]).toEqual([255, 255, 255, 255]);
  });
});

describe('a text that cannot be drawn faithfully', () => {
  const layer = async (change: Partial<TextLayer['runs'][number]> = {}): Promise<TextLayer> => {
    const { layer: made } = await convert(block('Chữ mới'));
    return { ...made, runs: made.runs.map((run) => ({ ...run, ...change })) };
  };

  it('is refused when a font is not there, and says which', async () => {
    const text = await layer({ font: 'Unknown-Bold' });
    expect(missingFonts(byName, text)).toEqual(['Unknown-Bold']);
    await expect(drawText(ck, byName, text)).rejects.toThrow('Unknown-Bold is not available');
  });

  it('is refused when the font has no sign for a character', async () => {
    const text = await layer();
    const runs = [{ ...text.runs[0]!, length: 2 }];
    await expect(drawText(ck, byName, { ...text, text: '漢字', runs })).rejects.toThrow('no sign');
  });

  it('is refused with settings that would be lost', async () => {
    await expect(drawText(ck, byName, await layer({ others: ['FauxBold'] }))).rejects.toThrow();
    await expect(drawText(ck, byName, await layer({ scale: [1.2, 1] }))).rejects.toThrow();
  });

  it('is drawn when only a style without letters has such things', async () => {
    const text = await layer();
    const gone = { ...text.runs[0]!, length: 0, font: 'Unknown-Bold', others: ['FauxBold'] };
    const more = { ...text, runs: [...text.runs, gone] };
    expect(missingFonts(byName, more)).toEqual([]);
    expect(await drawText(ck, byName, more)).toEqual(await drawText(ck, byName, text));
    const empty = { ...text, text: '', runs: [{ ...text.runs[0]!, length: 0 }] };
    expect(await drawText(ck, byName, empty)).toBeUndefined();
  });

  it('is drawn with all its lines, and says how tall its box has to be for them', async () => {
    const box = { left: 0, top: 0, right: 40, bottom: 30 };
    const text = { ...(await layer()), box };
    const drawn = (await drawText(ck, byName, text))!;
    expect(drawn.bottom).toBeGreaterThan(drawn.frames.ink.bottom);
    expect(drawn.bottom! - drawn.frames.ink.bottom).toBeLessThan(text.runs[0]!.leading);
    // In a box that ends there everything fits, and looks the same.
    const { bottom, ...same } = drawn;
    const taller = { ...text, box: { ...box, bottom: bottom! } };
    expect(await drawText(ck, byName, taller)).toEqual(same);
    const tooLow = { ...text, box: { ...box, bottom: bottom! - text.runs[0]!.leading } };
    expect((await drawText(ck, byName, tooLow))!.bottom).toBe(bottom);
  });
});

describe('pixels that are resized', () => {
  const data = new Uint8ClampedArray(20 * 10 * 4).fill(255);
  const square = { x: 10, y: 10, width: 20, height: 10, data };

  it.each([
    [[1, 0, 0, 1, 5, 6] as const, { x: 15, y: 16, width: 20, height: 10 }],
    [[2, 0, 0, 2, 0, 0] as const, { x: 20, y: 20, width: 40, height: 20 }],
    [[0.5, 0, 0, 0.5, 0, 0] as const, { x: 5, y: 5, width: 10, height: 5 }],
  ])('lie where %j puts them', (matrix, expected) => {
    const { x, y, width, height } = transformPixels(ck, square, matrix)!;
    const near = (actual: number, wanted: number) =>
      expect(Math.abs(actual - wanted)).toBeLessThanOrEqual(1);
    near(x, expected.x);
    near(y, expected.y);
    near(x + width, expected.x + expected.width);
    near(y + height, expected.y + expected.height);
  });
});
