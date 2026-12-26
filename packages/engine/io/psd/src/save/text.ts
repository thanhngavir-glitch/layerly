import { Reader } from '../byte-reader.js';
import { PsdError } from '../limits.js';
import { made, missingTo, spliced, type Splice } from './bytes.js';
import { isDescriptor, readDescriptor, type Descriptor, type Field } from './descriptor.js';
import {
  engineAt,
  engineDecimal,
  engineNumbers,
  engineText,
  listAt,
  numbersAt,
  readEngineData,
  type EngineValue,
} from './engine-data.js';
import type { Matrix } from './move.js';
import { blockOf, setBlock, type LayerRecord } from './structure.js';
import { changeBetween, runsAfter, paragraphStarts, placeBefore, runAt } from './text-change.js';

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
const BOX = [...SHAPE, 'Cookie', 'Photoshop', 'BoxBounds'];

function boxOf(engine: EngineValue): TextSides | undefined {
  const [left, top, right, bottom] = numbersAt(engine, ...BOX) ?? [];
  if (bottom === undefined) return undefined;
  return { left: left!, top: top!, right: right!, bottom };
}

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

/** What a text says, with the return at its end. */
export const textOf = (record: LayerRecord): string => storedText(readParts(record).engine);

/** How the edges of the letters are drawn, as a number of Photoshop's own. */
export const antiAliasOf = (record: LayerRecord): number =>
  Number(engineAt(readParts(record).engine, 'EngineDict', 'AntiAlias')?.value ?? 0);

/** The place of the text among all texts of the document, which the document refers to it by. */
export function textIndex(record: LayerRecord): number | undefined {
  const block = blockOf(record, 'TySh');
  if (!block) return undefined;
  const reader = new Reader(block.content);
  reader.skip(2 + 48 + 2);
  const index = readDescriptor(reader).fields.get('TextIndex')?.value;
  return typeof index === 'number' ? index : undefined;
}

export function setTextIndex(record: LayerRecord, index: number): void {
  const { content, settings } = readParts(record);
  const field = settings.fields.get('TextIndex');
  if (field?.type !== 'long') throw new PsdError('A text has no number');
  const bytes = made((writer) => writer.i32(index));
  setBlock(record, 'TySh', spliced(content, [{ start: field.start, end: field.end, bytes }]));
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
  const box = boxOf(engine);
  return {
    text: text.slice(0, -1).replaceAll('\r', '\n'),
    runs,
    align: ALIGNMENTS[
      Number(engineAt(paragraph, 'Justification')?.value ?? 0)
    ] as TextLayer['align'],
    matrix,
    ...(box && { box }),
  };
}

/**
 * How a text of a file looks after it says something else, so that it can be drawn like that.
 * `lengths` are those of the edit.
 */
export function withText(layer: TextLayer, text: string, lengths?: readonly number[]): TextLayer {
  const [before, after] = [`${layer.text}\n`, `${text}\n`];
  const old = layer.runs.map(
    ({ length }, index) => length + (index === layer.runs.length - 1 ? 1 : 0),
  );
  const runs = runsAfter(old, changeBetween(before, after), lengths).map(({ from, length }) => ({
    ...layer.runs[from]!,
    length,
  }));
  runs.at(-1)!.length -= 1;
  return { ...layer, text, runs };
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
 * `bottom` is where the box of the text ends from now on.
 */
export function changeText(
  record: LayerRecord,
  next: string,
  frames?: TextFrames,
  lengths?: readonly number[],
  bottom?: number,
): void {
  const { content, settings, engineStart, engine, end } = readParts(record);
  const before = storedText(engine);
  const after = `${next.replace(/\r\n?|\n/g, '\r')}\r`;
  if (after === before && !lengths && bottom === undefined) return;
  if (after.length === 1) throw new PsdError('A text cannot be empty. Delete the layer instead');
  const styles = readRuns(engine, 'StyleRun', before.length);
  const paragraphs = readRuns(engine, 'ParagraphRun', before.length);
  const change = changeBetween(before, after);
  const kept = runsAfter(styles.lengths, change, lengths);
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
  let bounds = frames?.bounds;
  if (bottom !== undefined) {
    const box = boxOf(engine);
    if (!box) throw new PsdError('A text without a box cannot have a taller one');
    replace(engineAt(engine, ...BOX, 3)!, new TextEncoder().encode(engineDecimal(bottom)));
    bounds = { ...box, bottom };
  }
  const data = spliced(old, splices);

  const outer: Splice[] = [
    { start: engineStart - 4, end: engineStart + old.length, bytes: withLength(data) },
    { ...placeOf(settings.fields.get('Txt ')), bytes: descriptorText(after.slice(0, -1)) },
    ...sideSplices(settings, { bounds, boundingBox: frames?.ink }),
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

function sideSplices(
  { fields }: Descriptor,
  sides: Record<'bounds' | 'boundingBox', TextSides | undefined>,
): Splice[] {
  return Object.entries(sides).flatMap(([key, box]) => {
    const found = fields.get(key)?.value;
    if (!box || !isDescriptor(found)) return [];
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
