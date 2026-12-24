import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TextBlock, TextLook } from '@design-studio/renderer-api';
import { loadCanvasKit, ParagraphShaper } from './index.js';

const look: TextLook = {
  fontFamily: 'Inter',
  fontWeight: 400,
  fontSize: 20,
  lineHeight: 1.2,
  letterSpacing: 0,
  color: [0, 0, 0, 1],
};
const block = (text: string, change: Partial<TextBlock> = {}, own: Partial<TextLook> = {}): TextBlock => ({
  text,
  runs: [{ length: text.length, look: { ...look, ...own } }],
  align: 'LEFT',
  verticalAlign: 'TOP',
  box: { width: 1, height: 1 },
  wraps: false,
  ...change,
});
const fonts = resolve(import.meta.dirname, '../../../../apps/web/public/fonts');
const source = (family: string, folder: string, weight: number) => ({
  family,
  weight,
  url: `${fonts}/${folder}/${weight}.ttf`,
});
const read = async (url: string) => new Uint8Array(readFileSync(url)).buffer;

let shaper: ParagraphShaper;
beforeAll(async () => {
  shaper = new ParagraphShaper(
    await loadCanvasKit(),
    {
      sources: [
        source('Inter', 'inter', 400),
        source('Inter', 'inter', 700),
        source('Be Vietnam Pro', 'be-vietnam-pro', 400),
        source('Noto Sans', 'noto-sans', 400),
        source('Noto Color Emoji', 'noto-color-emoji', 400),
      ],
      fallbacks: ['Inter', 'Noto Sans'],
      lastResort: 'Noto Color Emoji',
    },
    read,
    () => {},
  );
  await shaper.prepare(block('a'));
});

describe('shaping text', () => {
  it('grows sideways without a width and downwards with one', () => {
    const text = 'Người Việt ưu tiên chất lượng';
    const free = shaper.measure(block(text));
    expect(free.height).toBe(24);
    const wrapped = block(text, { wraps: true, box: { width: 120, height: 10 } });
    expect(shaper.measure(wrapped)).toEqual({ width: 120, height: 24 * shaper.lines(wrapped).length });
    expect(shaper.lines(wrapped).length).toBeGreaterThan(1);
    // The measured width is enough to keep the text on one line.
    expect(shaper.lines(block(text, { box: free, wraps: true }))).toHaveLength(1);
  });

  it('draws stacked Vietnamese marks as one glyph for each letter', () => {
    const text = 'Người Việt ưu tiên chất lượng';
    const [run, ...more] = shaper.glyphs(block(text));
    expect(more).toEqual([]);
    expect(run!.fontFamily).toBe('Inter');
    expect(run!.glyphs.map(({ id }) => id)).not.toContain(0);
    expect(run!.glyphs).toHaveLength([...text].length);
  });

  it('gives decomposed letters the same width as composed ones', () => {
    const text = 'chất lượng';
    expect(shaper.measure(block(text.normalize('NFD')))).toEqual(shaper.measure(block(text)));
  });

  it('puts the caret between characters and finds it again', () => {
    const whole = block('Việt\nNam');
    const xs = [0, 1, 2, 3, 4].map((index) => shaper.caret(whole, index).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(5);
    const second = shaper.caret(whole, 5);
    expect(second).toMatchObject({ x: 0, top: 24 });
    for (const index of [0, 2, 4, 5, 7, 8]) {
      const { x, top, bottom } = shaper.caret(whole, index);
      expect(shaper.indexAt(whole, { x, y: (top + bottom) / 2 })).toBe(index);
    }
  });

  it('never puts the caret inside a character that is made of several', () => {
    const text = 'a' + 'ệ'.normalize('NFD') + 'b';
    const whole = block(text);
    const { x } = shaper.caret(whole, 4);
    expect(text.length).toBe(5);
    expect(shaper.indexAt(whole, { x: x - 1, y: 10 })).toBe(4);
    expect([1, 4]).toContain(shaper.indexAt(whole, { x: shaper.caret(whole, 1).x + 4, y: 10 }));
  });

  it('gives an empty text and an empty last line the height of a line', () => {
    expect(shaper.measure(block('')).height).toBe(24);
    expect(shaper.caret(block(''), 0)).toMatchObject({ x: 0, top: 0 });
    expect(shaper.measure(block('a\n')).height).toBe(48);
    expect(shaper.caret(block('a\n'), 2)).toMatchObject({ x: 0, top: 24 });
    expect(shaper.caret(block('a\n\nb'), 2)).toMatchObject({ x: 0, top: 24 });
  });

  it('keeps the caret on the line that was clicked when the text wraps', () => {
    const wrapped = block('one two three', { wraps: true, box: { width: 60, height: 72 } });
    const [first] = shaper.lines(wrapped);
    const index = shaper.indexAt(wrapped, { x: 200, y: 5 });
    expect(index).toBe(first!.end);
    expect(shaper.caret(wrapped, index).top).toBe(0);
  });

  it('aligns lines and the whole text inside its box', () => {
    const box = { width: 200, height: 100 };
    const right = block('ab', { wraps: true, box, align: 'RIGHT', verticalAlign: 'BOTTOM' });
    expect(shaper.caret(right, 2)).toMatchObject({ x: 200, bottom: 100 });
    const [area] = shaper.selection(right, 0, 2);
    expect(area!.x + area!.width).toBeCloseTo(200);
    expect(area!.y).toBeCloseTo(76, 0);
  });

  it('uses another font for an unknown family and reports it', async () => {
    const unknown = block('Xin chào', {}, { fontFamily: 'Comic Neue' });
    expect(shaper.missingFonts(unknown)).toEqual(['Comic Neue']);
    expect(shaper.glyphs(unknown)[0]!.fontFamily).toBe('Inter');
  });

  it('loads the emoji font only when a text needs it', async () => {
    expect(shaper.fonts.isLoaded('Noto Color Emoji', 400)).toBe(false);
    const text = 'Xong 👩‍👩‍👧!';
    expect(shaper.isReady(block(text))).toBe(false);
    await shaper.fonts.load('Noto Color Emoji', 400);
    expect(shaper.isReady(block(text))).toBe(true);
    const emoji = shaper.glyphs(block(text)).find((run) => run.fontFamily === 'Noto Color Emoji')!;
    expect(emoji.glyphs).toHaveLength(1);
    expect(shaper.selection(block(text), 5, text.length - 1)).toHaveLength(1);
  });

  it('mixes looks in one text', async () => {
    const bold = { ...look, fontWeight: 700, color: [1, 0, 0, 1] as TextLook['color'] };
    const mixed = block('ab cd', { runs: [{ length: 3, look }, { length: 2, look: bold }] });
    await shaper.prepare(mixed);
    const runs = shaper.glyphs(mixed);
    expect(runs.map(({ fontWeight, color, glyphs }) => [fontWeight, color[0], glyphs.length])).toEqual([
      [400, 0, 3],
      [700, 1, 2],
    ]);
    expect(shaper.measure(mixed).width).toBeGreaterThan(shaper.measure(block('ab cd')).width);
  });

  it('knows how far letters reach out of their line', async () => {
    const text = block('Ấ', { box: { width: 100, height: 20 } }, { lineHeight: 0.8 });
    await shaper.prepare(text);
    const ink = shaper.ink(text)!;
    expect(ink.y).toBeLessThan(0);
    expect(ink.width).toBeLessThan(20);
    expect(shaper.ink(block(' '))).toBeUndefined();
  });

  it('knows which letters each sign stands for', async () => {
    const text = block('Người Việt');
    await shaper.prepare(text);
    const signs = shaper.glyphs(text).flatMap(({ glyphs }) => glyphs.map((glyph) => glyph.text));
    expect(signs.join('')).toBe('Người Việt');
  });

  it('draws a single coloured sign', async () => {
    const text = block('🎉');
    await shaper.prepare(text);
    const run = shaper.glyphs(text)[0]!;
    const picture = shaper.glyphPicture(run.fontFamily, 400, 20, run.glyphs[0]!.id)!;
    expect([...picture.bytes.subarray(1, 4)]).toEqual([...'PNG'].map((sign) => sign.charCodeAt(0)));
    expect(picture.width).toBeGreaterThan(60);
    expect(picture.box.width).toBeGreaterThan(15);
    expect(picture.box.width).toBeLessThan(30);
  });
});
