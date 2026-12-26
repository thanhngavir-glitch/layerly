import type { Layer } from 'ag-psd';
import { describe, expect, it } from 'vitest';
import { Reader } from '../byte-reader.js';
import type { MadeLayer } from '../samples.js';
import { readDescriptor, type Descriptor } from './descriptor.js';
import type { PsdEdit } from './edits.js';
import { engineAt, engineNumbers, engineText, numbersAt, readEngineData } from './engine-data.js';
import type { NewLayer } from './new-layer.js';
import { joined, readStructure, setBlock, writeStructure } from './structure.js';
import { box, edited, layersOf, makeDocument, recordOf } from './test-parts.js';
import { readText, textIndex, withText, type TextRun } from './text.js';

type Style = NonNullable<NonNullable<Layer['text']>['style']>;
const style = (name: string, more: Style = {}): Style => ({
  ...{ font: { name }, fontSize: 20, fillColor: { r: 255, g: 0, b: 0 } },
  ...more,
});
const textLayer = (id: number, text: string, more: Partial<Layer['text']> = {}): MadeLayer =>
  box(id, 0, {
    text: {
      ...{ text, transform: [1, 0, 0, 1, 12, 30], style: style('Sample-Bold') },
      ...more,
    } as Layer['text'],
  });
const pixels = { x: 3, y: 4, width: 2, height: 1, data: new Uint8ClampedArray(8).fill(255) };
const change = (id: number, text: string): PsdEdit => ({ type: 'text', id, text, pixels });
const sides = { left: 0, top: -10, right: 50, bottom: 4 };
const frames = { bounds: sides, ink: sides };

const withCache = (bytes: Uint8Array) => {
  const file = readStructure(bytes);
  const [content, filling] = [new Uint8Array(8).fill(5), new Uint8Array()];
  file.globals.push({ signature: '8BIM', key: 'Txt2', content, filling });
  return joined(writeStructure(file));
};
const document = withCache(
  makeDocument([
    box(1),
    textLayer(2, 'Xin chào'),
    textLayer(3, 'Đỏ và xanh', {
      styleRuns: [
        { length: 3, style: style('Sample-Bold') },
        { length: 7, style: style('Other-Light', { fontSize: 11, tracking: 50 }) },
      ],
    }),
    textLayer(4, 'Một\nHai\nBa'),
  ]),
);
const runsOf = (bytes: Uint8Array, id: number) =>
  readText(recordOf(bytes, id)).runs.map(({ length, font, size }) => [length, font, size]);

describe('a text of a file', () => {
  it('is read with its styles', () => {
    expect(readText(recordOf(document, 3))).toMatchObject({
      ...{ text: 'Đỏ và xanh', align: 'LEFT', matrix: [1, 0, 0, 1, 12, 30] },
      runs: [
        { length: 3, font: 'Sample-Bold', size: 20, color: [1, 0, 0, 1], others: [] },
        { length: 7, font: 'Other-Light', size: 11, tracking: 50 },
      ],
    });
  });

  it.each(['Chúc mừng năm mới', 'Ngắn', 'Có (ngoặc) \\ và ặẫữỹ 🎨', 'Xin\nchào\nbạn'])(
    'says %j afterwards, and nothing but the text changes',
    (text) => {
      const { after, changed } = edited(document, [change(2, text)]);
      const own = /^2 (TySh|box|channel -?\d|luni|shortName|lnsr)$/;
      expect(changed.filter((part) => !own.test(part))).toEqual(['global Txt2']);
      expect(readText(recordOf(after, 2)).text).toBe(text);
      expect(runsOf(after, 2)).toEqual([[text.length, 'Sample-Bold', 20]]);
      expect(recordOf(after, 2).box).toEqual({ top: 4, left: 3, bottom: 5, right: 5 });
      expect(layersOf(after).size).toBe(4);
    },
  );

  it('is the same bytes again when the old text comes back', () => {
    // The library that made this document puts other spaces between numbers than Photoshop.
    const start = edited(document, [change(3, 'Đỏ và xanh lá')]).after;
    const there = edited(start, [change(3, 'Đỏ ơi, xanh lá')]).after;
    const back = edited(there, [change(3, 'Đỏ và xanh lá')]).after;
    const block = (bytes: Uint8Array) =>
      recordOf(bytes, 3).blocks.find(({ key }) => key === 'TySh')!.content;
    expect(Buffer.compare(block(there), block(start))).not.toBe(0);
    expect(Buffer.compare(block(back), block(start))).toBe(0);
  });

  it.each<[string, string, number[]]>([
    ['typed at the end', 'Đỏ và xanh lá', [3, 10]],
    ['typed behind the first style', 'Đỏ ơi và xanh', [6, 7]],
    ['typed at the start', 'Màu Đỏ và xanh', [7, 7]],
    ['removed across both styles', 'Đxanh', [1, 4]],
  ])('gives characters the style they are typed in: %s', (_, text, lengths) => {
    const { after } = edited(document, [change(3, text)]);
    expect(runsOf(after, 3).map(([length]) => length)).toEqual(lengths);
  });

  it('drops a style when all its characters are gone', () => {
    const { after } = edited(document, [change(3, 'Đỏ ')]);
    expect(runsOf(after, 3)[0]).toEqual([3, 'Sample-Bold', 20]);
  });

  it.each([
    ['fewer', 'Một\nBa'],
    ['more', 'Một\nHai\nHai rưỡi\nBa'],
  ])('has one set of settings for each of %s paragraphs', (_, text) => {
    const { after } = edited(document, [change(4, text)]);
    const block = recordOf(after, 4).blocks.find(({ key }) => key === 'TySh')!;
    const from = Buffer.from(block.content).indexOf('\n\n<<');
    const engine = readEngineData(block.content.subarray(from));
    const lengths = numbersAt(engine, 'EngineDict', 'ParagraphRun', 'RunLengthArray');
    expect(lengths).toEqual(text.split('\n').map((line) => line.length + 1));
  });

  it('does not touch the list of all texts when it is only moved', () => {
    expect(edited(document, [{ type: 'move', id: 2, dx: 1, dy: 1 }]).changed).toEqual([
      ...['2 TySh', '2 box'],
    ]);
  });

  it('has the styles that the edit says, also when words of several change', () => {
    const next = 'Đỏ tươi và vàng';
    const lengths = [8, 7];
    const { after } = edited(document, [{ ...change(3, next), lengths } as PsdEdit]);
    const now = readText(recordOf(after, 3));
    expect(now.runs.map(({ length, font }) => [length, font])).toEqual([
      [8, 'Sample-Bold'],
      [7, 'Other-Light'],
    ]);
    expect(withText(readText(recordOf(document, 3)), next, lengths)).toEqual(now);
    // Also when only the styles change.
    const again = edited(after, [{ ...change(3, next), lengths: [2, 13] } as PsdEdit]).after;
    expect(readText(recordOf(again, 3)).runs.map(({ length }) => length)).toEqual([2, 13]);
    const wrong = { ...change(3, next), lengths: [8, 8] } as PsdEdit;
    expect(() => edited(document, [wrong])).toThrow('do not fit');
  });

  it.each(['Đỏ và xanh lá', 'Màu Đỏ và xanh', 'Đxanh', 'Đỏ '])(
    'can be drawn before it is written: %j',
    (text) => {
      const { after } = edited(document, [change(3, text)]);
      expect(withText(readText(recordOf(document, 3)), text)).toEqual(readText(recordOf(after, 3)));
    },
  );

  it('keeps its string and style when it is moved or resized', () => {
    const moved = edited(document, [{ type: 'move', id: 3, dx: 5, dy: -2 }]).after;
    expect(readText(recordOf(moved, 3))).toEqual({
      ...readText(recordOf(document, 3)),
      matrix: [1, 0, 0, 1, 17, 28],
    });
    const matrix = [2, 0, 0, 2, -10, 0] as const;
    const { after } = edited(document, [{ type: 'transform', id: 3, matrix, pixels }]);
    expect(readText(recordOf(after, 3)).matrix).toEqual([2, 0, 0, 2, 14, 60]);
  });

  it('refuses what would look different afterwards', () => {
    const refused = (more: Partial<Layer['text']>) => () =>
      edited(makeDocument([textLayer(2, 'Xin chào', more)]), [change(2, 'Khác')]);
    expect(refused({ orientation: 'vertical' })).toThrow('Vertical');
    expect(refused({ warp: { style: 'arc', value: 50 } })).toThrow('Warped');
    expect(() => edited(document, [change(2, '')])).toThrow('empty');
    expect(() => edited(document, [change(1, 'Khác')])).toThrow('not a text');
  });

  it('keeps its own name, and otherwise is called what it says', () => {
    const name = (bytes: Uint8Array) => [...layersOf(bytes).keys()][1];
    expect(name(edited(document, [change(2, 'Khác')]).after)).toBe('Layer 2');
    const file = readStructure(document);
    setBlock(file.records[1]!, 'lnsr', new TextEncoder().encode('rend'));
    const named = joined(writeStructure(file));
    expect(name(edited(named, [change(2, 'Hai\ndòng')]).after)).toBe('Hai dòng');
  });
});

describe('a new text', () => {
  const run = (length: number, more: Partial<TextRun> = {}): TextRun => ({
    ...{ length, font: 'Inter-Regular', size: 24, leading: 30, tracking: 20 },
    ...{ color: [0, 0.4, 0.8, 1], scale: [1, 1], isUpperCase: false, others: [] },
    ...more,
  });
  const text = 'Tiếng Việt: ặ ẫ\nữ ỹ đậm';
  const layer = {
    ...{ text, align: 'CENTER' as const, matrix: [1, 0, 0, 1, 20.5, 30] as const },
    runs: [run(text.length - 3), run(3, { font: 'Inter-Bold', size: 30, color: [1, 0, 0, 1] })],
  };
  const add = (more: Partial<typeof layer & { box: typeof sides }> = {}, isLarge = false) => {
    const added: NewLayer = { name: 'Chữ', pixels, text: { layer: { ...layer, ...more }, frames } };
    return edited(withCache(makeDocument([box(1)], isLarge)), [
      { type: 'add', parent: null, above: 1, layer: added },
    ]);
  };

  it.each([false, true])('can be read back as it was meant (PSB: %s)', (isLarge) => {
    const { after, changed } = add({}, isLarge);
    const now = readText(recordOf(after, 91));
    expect(now).toMatchObject({ text, align: 'CENTER', matrix: layer.matrix });
    expect(now.box).toBeUndefined();
    now.runs.forEach((each, index) => {
      const { color, ...rest } = layer.runs[index]!;
      expect(each).toMatchObject(rest);
      color.forEach((part, at) => expect(each.color[at]).toBeCloseTo(part, 5));
    });
    expect(changed).toContain('global Txt2');
    expect(changed.filter((part) => part.startsWith('1 '))).toEqual([]);
    expect(layersOf(after).get('Chữ')?.kind).toBe('text');
  });

  it('has the same blocks as a layer of Photoshop, all filled up', () => {
    const { blocks } = recordOf(add().after, 91);
    expect(blocks.map(({ key }) => key)).toEqual([
      ...['TySh', 'luni', 'lyid', 'clbl', 'infx', 'knko', 'lspf', 'lclr', 'shmd', 'fxrp'],
    ]);
    expect(blocks.filter(({ content }) => content.length % 4 !== 0)).toEqual([]);
  });

  it('has a box when it is broken into lines by one', () => {
    const { after } = add({ align: 'CENTER', box: { left: 0, top: 0, right: 90, bottom: 40 } });
    expect(readText(recordOf(after, 91)).box).toEqual({ left: 0, top: 0, right: 90, bottom: 40 });
  });

  it('gets a taller box when its words need one, and nothing else about the box changes', () => {
    const low = { left: -1.5, top: 2, right: 90, bottom: 40.25 };
    const { after: start } = add({ box: low });
    const placed = { bounds: { left: 7, top: 7, right: 8, bottom: 8 }, ink: sides };
    const words = { ...change(91, 'Dài hơn nhiều'), frames: placed } as PsdEdit;
    const { after } = edited(start, [{ ...words, bottom: 95.5 } as PsdEdit]);
    expect(readText(recordOf(after, 91))).toMatchObject({
      ...{ text: 'Dài hơn nhiều', box: { ...low, bottom: 95.5 } },
      matrix: readText(recordOf(start, 91)).matrix,
    });
    const boundsOf = (bytes: Uint8Array) => {
      const block = recordOf(bytes, 91).blocks.find(({ key }) => key === 'TySh')!;
      const reader = new Reader(block.content);
      // The version, the matrix and the version of what follows.
      reader.skip(2 + 48 + 2);
      const { fields } = readDescriptor(reader).fields.get('bounds')!.value as Descriptor;
      return ['Left', 'Top ', 'Rght', 'Btom'].map((side) => fields.get(side)!.value);
    };
    expect(boundsOf(after)).toEqual([-1.5, 2, 90, 95.5]);
    // Without a new place for its end, the box stays the one that it was.
    const same = edited(start, [words]).after;
    expect(readText(recordOf(same, 91)).box).toEqual(low);
    expect(() => edited(add().after, [{ ...words, bottom: 95.5 } as PsdEdit])).toThrow('box');
  });

  it('can be changed like any other', () => {
    const { after } = edited(add().after, [change(91, `${text} thêm`)]);
    expect(runsOf(after, 91)).toEqual([
      [text.length - 3, 'Inter-Regular', 24],
      [8, 'Inter-Bold', 30],
    ]);
  });

  it('gets a place of its own among the texts of the document', () => {
    const places = [2, 3].map((id) => ({ index: id, layer: textLayer(id, 'Chữ', { index: id }) }));
    const bytes = makeDocument(places.map((each) => each.layer));
    const { after } = edited(bytes, [
      ...[1, 2].map(
        (): PsdEdit => ({
          ...{ type: 'add', parent: null, above: 3 },
          layer: { name: 'Chữ', pixels, text: { layer, frames } },
        }),
      ),
    ]);
    const all = readStructure(after).records.map((record) => textIndex(record));
    expect(new Set(all).size).toBe(4);
  });

  it('is refused when its styles are for another text', () => {
    expect(() => add({ runs: [run(2)] })).toThrow('do not fit');
  });
});

describe('the settings of a text', () => {
  it('are found with the place where they are written', () => {
    const source = new Uint8Array(
      Buffer.from('<< /A [ 1 -2.5 .5 ] /B << /C true /D (x) >> >>', 'latin1'),
    );
    const value = readEngineData(source);
    expect(numbersAt(value, 'A')).toEqual([1, -2.5, 0.5]);
    const { start, end } = engineAt(value, 'B', 'C')!;
    expect(Buffer.from(source.subarray(start, end)).toString()).toBe('true');
  });

  it.each(['a(b)c\\', 'ặẫữỹ', 'Ĩ Ũ ĩ', '\u5c28\u285c\u0d0a', '🎨'])('can hold %j', (text) => {
    const source = Buffer.concat([
      Buffer.from('<< /T '),
      engineText(text),
      Buffer.from(' /N '),
      engineNumbers([3, 4]),
      Buffer.from(' >>'),
    ]);
    const value = readEngineData(new Uint8Array(source));
    expect(engineAt(value, 'T')?.value).toBe(text);
    expect(numbersAt(value, 'N')).toEqual([3, 4]);
  });
});
