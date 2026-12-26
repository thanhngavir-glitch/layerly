import { describe, expect, it } from 'vitest';
import type { PsdEdit } from './edits.js';
import { engineAt, listAt, numbersAt, readEngineData, type EngineValue } from './engine-data.js';
import { joined, readStructure, writeStructure } from './structure.js';
import { box, edited, makeDocument, recordOf } from './test-parts.js';
import { readText, textIndex, type TextRun } from './text.js';

const run = (length: number, font = 'Sample-Regular', size = 24): TextRun => ({
  ...{ length, font, size, leading: 30, tracking: 20, color: [0, 0.5, 1, 1] },
  ...{ scale: [1, 1], isUpperCase: false, others: [] },
});
const pixels = { x: 3, y: 4, width: 2, height: 1, data: new Uint8ClampedArray(8).fill(255) };
const sides = { left: 0, top: 0, right: 90, bottom: 40 };
const add = (text: string, runs = [run(text.length)], more = {}): PsdEdit => ({
  ...{ type: 'add', parent: null, above: 1 },
  layer: {
    ...{ name: text, pixels },
    text: {
      layer: { text, runs, align: 'CENTER', matrix: [1, 0, 0, 1, 20, 30], ...more },
      frames: { bounds: sides, ink: sides },
    },
  },
});
const change = (id: number, text: string, lengths?: number[]): PsdEdit => ({
  ...{ type: 'text', id, text, pixels },
  ...(lengths && { lengths }),
});

function cacheOf(bytes: Uint8Array): EngineValue | undefined {
  const block = readStructure(bytes).globals.find(({ key }) => key === 'Txt2');
  if (!block) return undefined;
  return readEngineData(
    new Uint8Array(Buffer.concat([Buffer.from('<<'), block.content, Buffer.from('>>')])),
  );
}
/** What the document knows about the text of a layer. */
function entryOf(bytes: Uint8Array, id: number) {
  const cache = cacheOf(bytes);
  const entry = listAt(cache, '1', '1')![textIndex(recordOf(bytes, id))!];
  const lengths = (name: string) =>
    listAt(entry, '0', name, '0')!.map((each) => Number(engineAt(each, '1')!.value));
  const fonts = listAt(cache, '0', '1', '0')!;
  return {
    text: engineAt(entry, '0', '0')!.value,
    paragraphs: lengths('5'),
    styles: lengths('6'),
    fonts: listAt(entry, '0', '6', '0')!.map((each) => {
      const at = Number(engineAt(each, '0', '0', '6', '0')!.value);
      return engineAt(fonts[at], '0', '0', '0')!.value;
    }),
    lines: listAt(entry, '1', '2')!.length,
    frame: listAt(cache, '0', '8', '0')![Number(engineAt(listAt(entry, '1', '0')![0], '0')!.value)],
  };
}

const plain = makeDocument([box(1)]);
const styled = [run(3), run(4, 'Sample-Bold', 30), run(3)];
const document = edited(plain, [add('Một\nhai'), add('Đỏ và xanh', styled)]).after;

describe('the list of all texts', () => {
  it('is made for the first text of a document', () => {
    expect(cacheOf(plain)).toBeUndefined();
    expect(entryOf(document, 91)).toMatchObject({
      ...{ text: 'Một\rhai\r', paragraphs: [4, 4], styles: [8], fonts: ['Sample-Regular'] },
    });
    expect(entryOf(document, 92)).toMatchObject({
      ...{ text: 'Đỏ và xanh\r', paragraphs: [11], styles: [3, 4, 4], lines: 0 },
      fonts: ['Sample-Regular', 'Sample-Bold', 'Sample-Regular'],
    });
  });

  it('has the corners of a box as curves', () => {
    const { after } = edited(document, [add('Trong khung', undefined, { box: sides })]);
    expect(numbersAt(entryOf(after, 93).frame, '0', '1', '0')).toEqual([
      ...[0, 0, 0, 0, 90, 0, 90, 0, 90, 0, 90, 0, 90, 40, 90, 40],
      ...[90, 40, 90, 40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 0, 0, 0],
    ]);
  });

  it('has the taller box of a changed text, also of its copy, and of no other', () => {
    const boxed = edited(document, [
      add('Trong khung', undefined, { box: sides }),
      add('Khung khác', undefined, { box: sides }),
    ]).after;
    const heights = (bytes: Uint8Array, id: number) => {
      const all = numbersAt(entryOf(bytes, id).frame, '0', '1', '0')!;
      return [...new Set(all.filter((_, index) => index % 2 === 1))];
    };
    const { after, added } = edited(boxed, [
      { ...change(93, 'Nhiều chữ hơn trong khung'), bottom: 70.5 } as PsdEdit,
      { type: 'copy', id: 93, parent: null, above: 93 },
    ]);
    expect(entryOf(after, 93).text).toBe('Nhiều chữ hơn trong khung\r');
    expect(heights(after, 93)).toEqual([0, 70.5]);
    expect(heights(after, added[0]!)).toEqual([0, 70.5]);
    expect(heights(after, 94)).toEqual([0, 40]);
    const later = { ...change(added[0]!, 'Lại thêm nhiều chữ nữa'), bottom: 100 } as PsdEdit;
    const last = edited(after, [later]).after;
    expect([93, 94, added[0]!].map((id) => heights(last, id)[1])).toEqual([70.5, 40, 100]);
  });

  it('says what a changed text says, and all others stay', () => {
    const { after } = edited(document, [change(92, 'Đỏ (tươi) và\nxanh', [8, 6, 3])]);
    expect(entryOf(after, 92)).toMatchObject({
      ...{ text: 'Đỏ (tươi) và\rxanh\r', paragraphs: [13, 5], styles: [8, 6, 4], lines: 0 },
    });
    expect(entryOf(after, 91)).toEqual(entryOf(document, 91));
  });

  it.each([
    ['typed at the end', 'Đỏ và xanh lá'],
    ['removed', 'Đxanh'],
    ['the same', 'Đỏ và xanh'],
  ])('has the same styles as the layer when something was %s', (_, text) => {
    const { after } = edited(document, [change(92, text)]);
    const lengths = readText(recordOf(after, 92)).runs.map(({ length }) => length);
    lengths[lengths.length - 1]! += 1;
    expect(entryOf(after, 92).styles).toEqual(lengths);
  });

  it('goes on over many saves', () => {
    const second = edited(document, [change(91, 'Lần hai'), add('Mới')]).after;
    const third = edited(second, [change(91, 'Lần\nba'), { type: 'delete', id: 92 }]).after;
    const fourth = edited(third, [add('Thêm')]).after;
    expect([91, 93, 94].map((id) => entryOf(fourth, id).text)).toEqual([
      ...['Lần\rba\r', 'Mới\r', 'Thêm\r'],
    ]);
  });

  it('has the copy of a text with a frame of its own', () => {
    const copy: PsdEdit = { type: 'copy', id: 92, parent: null, above: 92 };
    const { after, added } = edited(document, [copy]);
    const own = { frame: expect.anything() };
    expect({ ...entryOf(after, added[0]!), ...own }).toEqual({ ...entryOf(document, 92), ...own });
    const cache = cacheOf(after);
    const frames = listAt(cache, '1', '1')!.map(
      (entry) => engineAt(listAt(entry, '1', '0')![0], '0')!.value,
    );
    expect(frames).toEqual([0, 1, 2]);
    expect(listAt(cache, '0', '8', '0')).toHaveLength(3);
  });

  it('knows what copies said when they were made, and what they say now', () => {
    const copy = (id: number): PsdEdit => ({ type: 'copy', id, parent: null, above: id });
    // The numbers of the layers go on from 92.
    const { after, added } = edited(document, [
      ...[change(92, 'Đỏ và xanh lá'), copy(92), copy(93), add('Mới'), copy(95)],
      ...[copy(91), change(97, 'Một đổi\nhai'), { type: 'delete', id: 91 } as PsdEdit],
    ]);
    expect(added).toEqual([93, 94, 95, 96, 97]);
    expect([92, 93, 94, 95, 96, 97].map((id) => entryOf(after, id).text)).toEqual([
      ...['Đỏ và xanh lá\r', 'Đỏ và xanh lá\r', 'Đỏ và xanh lá\r', 'Mới\r', 'Mới\r'],
      'Một đổi\rhai\r',
    ]);
    expect(readText(recordOf(after, 97)).text).toBe('Một đổi\nhai');
  });

  it('is taken out when it says something else than the layers', () => {
    const file = readStructure(document);
    const other = file.records.find((record) => textIndex(record) === 0)!;
    // As if another program had changed a text without knowing about the list.
    const text = other.blocks.find(({ key }) => key === 'TySh')!;
    text.content = new Uint8Array(text.content);
    const at = Buffer.from(text.content).indexOf(Buffer.from([0x00, 0x68, 0x00, 0x61, 0x00, 0x69]));
    const engine = Buffer.from(text.content).indexOf('/Text');
    const place = at > engine ? at : Buffer.from(text.content).indexOf('\0h\0a\0i', engine);
    text.content[place + 1] = 0x62;
    const bytes = joined(writeStructure(file));
    expect(cacheOf(bytes)).toBeDefined();
    expect(cacheOf(edited(bytes, [change(92, 'Khác')]).after)).toBeUndefined();
  });

  it('is taken out when a text changes twice at once', () => {
    const { after } = edited(document, [change(92, 'Khác'), change(92, 'Khác nữa')]);
    expect(cacheOf(after)).toBeUndefined();
    expect(readText(recordOf(after, 92)).text).toBe('Khác nữa');
  });
});
