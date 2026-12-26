import { Reader } from '../byte-reader.js';
import { PsdError } from '../limits.js';
import { made, missingTo, spliced, type Splice } from './bytes.js';
import { isDescriptor, readDescriptor, type Descriptor, type Field } from './descriptor.js';
import {
  engineAt,
  engineNumbers,
  engineText,
  listAt,
  numbersAt,
  readEngineData,
  type EngineValue,
} from './engine-data.js';
import type { Matrix } from './move.js';
import { blockOf, setBlock, type LayerRecord } from './structure.js';

/** How some characters of a text look. Sizes are those before the matrix of the layer. */
export type TextRun = {
  length: number;
  /** The PostScript name, which is how Photoshop finds a font. */
  font: string;
  size: number;
  /** From one line to the next. */
  leading: number;
  /** In thousandths of the size. */
  tracking: number;
  /** From 0 to 1. */
  color: [r: number, g: number, b: number, a: number];
  scale: [across: number, down: number];
  isUpperCase: boolean;
  /** Settings that change how the text looks and are not described here. */
  others: string[];
};
export type TextSides = { left: number; top: number; right: number; bottom: number };
export type TextLayer = {
  /** With `\n` between paragraphs. Photoshop's own line breaks inside a paragraph are `\u0003`. */
  text: string;
  runs: TextRun[];
  align: 'LEFT' | 'RIGHT' | 'CENTER' | 'JUSTIFIED';
  /** Leads from the text to the document. A line of a point text starts at zero. */
  matrix: Matrix;
  /** The box that the text is broken into, when it has one. */
  box?: TextSides;
};

type TextParts = {
  content: Uint8Array;
  matrix: Matrix;
  settings: Descriptor;
  engineStart: number;
  engine: EngineValue;
  /** Where the zeros start that fill the block up. */
  end: number;
};

const SIDES_BEHIND = 16;
const ALIGNMENTS = ['LEFT', 'RIGHT', 'CENTER', 'JUSTIFIED', 'JUSTIFIED', 'JUSTIFIED', 'JUSTIFIED'];

function readParts(record: LayerRecord): TextParts {
  const block = blockOf(record, 'TySh');
  if (!block) throw new PsdError('This layer is not a text');
  const { content } = block;
  const reader = new Reader(content);
  reader.skip(2);
  const matrix = Array.from({ length: 6 }, reader.f64) as unknown as Matrix;
  reader.skip(2);
  const settings = readDescriptor(reader);
  reader.skip(2);
  const warp = readDescriptor(reader);
  reader.skip(SIDES_BEHIND);
  const end = reader.at;
  const data = settings.fields.get('EngineData');
  if (!(data?.value instanceof Uint8Array))
    throw new PsdError('The text has none of the settings that Photoshop needs to draw it');
  if (settings.fields.get('Ornt')?.value !== 'Hrzn')
    throw new PsdError('Vertical text cannot be changed here');
  if (warp.fields.get('warpStyle')?.value !== 'warpNone')
    throw new PsdError('Warped text cannot be changed here');
  const engine = readEngineData(data.value);
  const kind = engineAt(engine, ...SHAPE, 'ShapeType')?.value;
  if (settings.fields.has('TxPT') || settings.fields.has('TxPR') || (kind !== 0 && kind !== 1))
    throw new PsdError('Text on a path or in a shape cannot be changed here');
  return { content, matrix, settings, engineStart: data.start + 4, engine, end };
}

const SHAPE = ['EngineDict', 'Rendered', 'Shapes', 'Children', 0];

type Runs = {
  lengths: number[];
  sheets: EngineValue[];
  lengthsAt: EngineValue;
  sheetsAt: EngineValue;
};

function readRuns(engine: EngineValue, name: string, units: number): Runs {
  const from = engineAt(engine, 'EngineDict', name);
  const lengths = numbersAt(from, 'RunLengthArray');
  const sheets = listAt(from, 'RunArray');
  const total = lengths?.reduce((all, length) => all + length, 0);
  if (!lengths || !sheets || lengths.length !== sheets.length || total !== units)
    throw new PsdError('The styles of the text do not fit its characters');
  const [lengthsAt, sheetsAt] = [engineAt(from, 'RunLengthArray')!, engineAt(from, 'RunArray')!];
  return { lengths, sheets, lengthsAt, sheetsAt };
}

const storedText = (engine: EngineValue): string => {
  const text = engineAt(engine, 'EngineDict', 'Editor', 'Text')?.value;
  if (typeof text !== 'string' || !text.endsWith('\r'))
    throw new PsdError('The text of a layer is stored in an unknown way');
  return text;
};

/** The place of the text among all texts of the document, which the document refers to it by. */
export function textIndex(record: LayerRecord): number | undefined {
  const block = blockOf(record, 'TySh');
  if (!block) return undefined;
  const reader = new Reader(block.content);
  reader.skip(2 + 48 + 2);
  const index = readDescriptor(reader).fields.get('TextIndex')?.value;
  return typeof index === 'number' ? index : undefined;
}

/** Describes a text, so that it can be drawn. */
export function readText(record: LayerRecord): TextLayer {
  const { matrix, engine } = readParts(record);
  const text = storedText(engine);
  const { lengths, sheets } = readRuns(engine, 'StyleRun', text.length);
  const paragraphs = readRuns(engine, 'ParagraphRun', text.length);
  const resources = engineAt(engine, 'ResourceDict');
  const normal = Number(engineAt(resources, 'TheNormalStyleSheet')?.value ?? 0);
  const base = engineAt(resources, 'StyleSheetSet', normal, 'StyleSheetData');
  const paragraph = engineAt(paragraphs.sheets[0], 'ParagraphSheet', 'Properties');
  const autoLeading = Number(engineAt(paragraph, 'AutoLeading')?.value ?? 1.2);
  const runs = sheets.map((sheet, index): TextRun => {
    const own = engineAt(sheet, 'StyleSheet', 'StyleSheetData');
    const find = (name: string) => engineAt(own, name) ?? engineAt(base, name);
    const number = (name: string, otherwise: number) => Number(find(name)?.value ?? otherwise);
    const size = number('FontSize', 12);
    const isAuto = find('AutoLeading')?.value !== false;
    const font = engineAt(resources, 'FontSet', number('Font', 0), 'Name')?.value;
    if (typeof font !== 'string') throw new PsdError('A text has a font without a name');
    const [a = 1, r = 0, g = 0, b = 0] = numbersAt(find('FillColor'), 'Values') ?? [];
    const others = Object.entries(PLAIN)
      .filter(([name, plain]) => (find(name)?.value ?? plain) !== plain)
      .map(([name]) => name);
    return {
      ...{ length: lengths[index]!, font, size, others },
      leading: isAuto ? size * autoLeading : number('Leading', size * autoLeading),
      tracking: number('Tracking', 0),
      color: [r, g, b, a],
      scale: [number('HorizontalScale', 1), number('VerticalScale', 1)],
      isUpperCase: number('FontCaps', 0) === 2,
    };
  });
  // The last character is a return that is always there and never seen.
  runs.at(-1)!.length -= 1;
  const [left, top, right, bottom] =
    numbersAt(engine, ...SHAPE, 'Cookie', 'Photoshop', 'BoxBounds') ?? [];
  return {
    text: text.slice(0, -1).replaceAll('\r', '\n'),
    runs,
    align: ALIGNMENTS[
      Number(engineAt(paragraph, 'Justification')?.value ?? 0)
    ] as TextLayer['align'],
    matrix,
    ...(bottom !== undefined && { box: { left: left!, top: top!, right: right!, bottom } }),
  };
}

/** What these settings are when they do nothing. */
const PLAIN = {
  FauxBold: false,
  FauxItalic: false,
  BaselineShift: 0,
  FontBaseline: 0,
  Underline: false,
  Strikethrough: false,
  StrokeFlag: false,
} as const;

export type TextFrames = {
  /** The lines from side to side, in the coordinates of the text. Not used for a text with a box. */
  bounds: TextSides;
  /** Around everything that is drawn. */
  ink: TextSides;
};

/**
 * Changes what a text says and leaves everything else as it is written in the file. New
 * characters look like the one they are put behind, as they would when somebody types them.
 */
export function changeText(record: LayerRecord, next: string, frames?: TextFrames): void {
  const { content, settings, engineStart, engine, end } = readParts(record);
  const before = storedText(engine);
  const after = `${next.replace(/\r\n?|\n/g, '\r')}\r`;
  if (after === before) return;
  if (after.length === 1) throw new PsdError('A text cannot be empty. Delete the layer instead');
  const styles = readRuns(engine, 'StyleRun', before.length);
  const paragraphs = readRuns(engine, 'ParagraphRun', before.length);
  const change = changeBetween(before, after);
  const kept = keepRuns(styles.lengths, change);
  const starts = paragraphStarts(after);
  const sheets = starts.map((start) => runAt(paragraphs.lengths, placeBefore(start, change)));

  const old = settings.fields.get('EngineData')!.value as Uint8Array;
  const sheetBytes = ({ start, end }: EngineValue) => old.subarray(start, end);
  const splices: Splice[] = [];
  const replace = ({ start, end }: EngineValue, bytes: Uint8Array) =>
    splices.push({ start, end, bytes });
  const replaceSheets = ({ sheets: all, sheetsAt }: Runs, wanted: readonly number[]) => {
    if (wanted.length === all.length && wanted.every((from, index) => from === index)) return;
    const gap = new TextEncoder().encode('\n\t\t\t');
    replace(
      sheetsAt,
      made((writer) => {
        writer.text('[');
        for (const from of wanted) {
          writer.put(gap);
          writer.put(sheetBytes(all[from]!));
        }
        writer.text('\n\t\t]');
      }),
    );
  };
  replace(engineAt(engine, 'EngineDict', 'Editor', 'Text')!, engineText(after));
  replace(styles.lengthsAt, engineNumbers(kept.map(({ length }) => length)));
  replaceSheets(
    styles,
    kept.map(({ from }) => from),
  );
  replace(
    paragraphs.lengthsAt,
    engineNumbers(starts.map((start, index) => (starts[index + 1] ?? after.length) - start)),
  );
  replaceSheets(paragraphs, sheets);
  const data = spliced(old, splices);

  const outer: Splice[] = [
    { start: engineStart - 4, end: engineStart + old.length, bytes: withLength(data) },
    { ...placeOf(settings.fields.get('Txt ')), bytes: descriptorText(after.slice(0, -1)) },
    ...(frames ? sideSplices(settings, frames) : []),
  ];
  const now = spliced(content.subarray(0, end), outer);
  setBlock(
    record,
    'TySh',
    made((writer) => {
      writer.put(now);
      writer.zeros(missingTo(4, now.length));
    }),
  );
}

function placeOf(field: Field | undefined): { start: number; end: number } {
  if (!field) throw new PsdError('The text of a layer is stored in an unknown way');
  return { start: field.start, end: field.end };
}

const withLength = (bytes: Uint8Array) =>
  made((writer) => {
    writer.u32(bytes.length);
    writer.put(bytes);
  });

/** Texts in descriptors end with a zero that is counted. */
const descriptorText = (text: string) =>
  made((writer) => {
    writer.u32(text.length + 1);
    for (const unit of [...Array(text.length).keys()]) writer.u16(text.charCodeAt(unit));
    writer.u16(0);
  });

function sideSplices({ fields }: Descriptor, { bounds, ink }: TextFrames): Splice[] {
  const sides = { bounds, boundingBox: ink };
  return Object.entries(sides).flatMap(([key, box]) => {
    const found = fields.get(key)?.value;
    if (!isDescriptor(found)) return [];
    const values: [string, number][] = [
      ...([
        ['Left', box.left],
        ['Top ', box.top],
      ] as [string, number][]),
      ...([
        ['Rght', box.right],
        ['Btom', box.bottom],
      ] as [string, number][]),
    ];
    return values.flatMap(([side, value]) => {
      const field = found.fields.get(side);
      if (!field) return [];
      return [{ start: field.end - 8, end: field.end, bytes: made((writer) => writer.f64(value)) }];
    });
  });
}

/** The part of a text that is different: `removed` characters at `at` became `added` ones. */
type Change = { at: number; removed: number; added: number };

function changeBetween(before: string, after: string): Change {
  const most = Math.min(before.length, after.length);
  let at = 0;
  while (at < most && before[at] === after[at]) at += 1;
  let same = 0;
  while (same < most - at && before.at(-1 - same) === after.at(-1 - same)) same += 1;
  return { at, removed: before.length - at - same, added: after.length - at - same };
}

const runAt = (lengths: readonly number[], place: number): number => {
  let end = 0;
  const found = lengths.findIndex((length) => (end += length) > place);
  return found < 0 ? lengths.length - 1 : found;
};

/** Where a character was before the change. New ones take the place of what they replace. */
const placeBefore = (place: number, { at, removed, added }: Change): number => {
  if (place < at) return place;
  return place < at + added ? Math.max(0, removed > 0 ? at : at - 1) : place - added + removed;
};

function keepRuns(
  lengths: readonly number[],
  { at, removed, added }: Change,
): { from: number; length: number }[] {
  const grown = runAt(lengths, placeBefore(at, { at, removed, added: Math.max(1, added) }));
  let start = 0;
  return lengths.flatMap((length, from) => {
    const end = start + length;
    const lost = Math.max(0, Math.min(end, at + removed) - Math.max(start, at));
    start = end;
    const left = length - lost + (from === grown ? added : 0);
    return left > 0 ? [{ from, length: left }] : [];
  });
}

function paragraphStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length - 1; index += 1)
    if (text[index] === '\r') starts.push(index + 1);
  return starts;
}
