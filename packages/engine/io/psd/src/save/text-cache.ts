import { PsdError } from '../limits.js';
import { made, missingTo, spliced, type Splice } from './bytes.js';
import {
  engineAt,
  engineDecimal,
  engineText,
  listAt,
  readEngineData,
  type EngineValue,
} from './engine-data.js';
import { blockOf, type GlobalBlock, type LayerRecord, type PsdStructure } from './structure.js';
import { EMPTY_TEXT_CACHE } from './text-cache-base.js';
import { changeBetween, runsAfter, paragraphStarts, placeBefore, runAt } from './text-change.js';
import {
  antiAliasOf,
  readText,
  textIndex,
  textOf,
  type TextLayer,
  type TextSides,
} from './text.js';

/**
 * Photoshop keeps all texts of a document once more in this block: what they say, how they look
 * and how their lines were laid out. It believes this block more than the layers. A text that
 * says something else here loses its new words, and one that is missing has to be updated by hand.
 */
const TEXT_CACHE = 'Txt2';

/** The names in this block are numbers. */
const FONTS = ['0', '1', '0'];
const FRAMES = ['0', '8', '0'];
const TEXTS = ['1', '1'];
const [MODEL, VIEW] = ['0', '1'] as const;
const [WORDS, PARAGRAPHS, STYLES] = ['0', '5', '6'] as const;
/** How many lines each paragraph has, and the lines with their letters. */
const [LINE_COUNTS, LINES] = ['1', '2'] as const;

export type ChangedText = {
  /** What it said before. New texts said nothing. */
  before?: string;
  lengths?: readonly number[];
  /** For a copy, the number of the text that it was made from, which said `before`. */
  copyOf?: number;
  /** How much further down the box ends than it did before. */
  down?: number;
};
export type ChangedTexts = ReadonlyMap<LayerRecord, ChangedText>;

/** How many texts the document knows about. The next one gets this number. */
export function countCachedTexts(file: PsdStructure): number {
  const block = file.globals.find(({ key }) => key === TEXT_CACHE);
  if (!block) return 0;
  try {
    return listAt(open(block.content).root, ...TEXTS)?.length ?? 0;
  } catch (error) {
    if (error instanceof PsdError) return 0;
    throw error;
  }
}

/**
 * Tells the document about the changed texts. When its block does not fit the layers, it is
 * taken out: then Photoshop asks to update the texts, and reads them from the layers.
 */
export function updateTextCache(file: PsdStructure, changed: ChangedTexts): void {
  if (changed.size === 0) return;
  const at = file.globals.findIndex(({ key }) => key === TEXT_CACHE);
  let content: Uint8Array | undefined;
  try {
    content = withTexts(file.globals[at]?.content ?? EMPTY_TEXT_CACHE, file, changed);
  } catch (error) {
    if (!(error instanceof PsdError)) throw error;
  }
  const others = file.globals.filter(({ key }) => key !== TEXT_CACHE);
  if (!content) {
    file.globals = others;
    return;
  }
  const block: GlobalBlock = {
    ...{ signature: '8BIM', key: TEXT_CACHE, content },
    filling: new Uint8Array(missingTo(4, content.length)),
  };
  // Photoshop writes it right behind the patterns.
  const place = at < 0 ? others.findIndex(({ key }) => key === 'Patt') + 1 : at;
  file.globals = [...others.slice(0, place), block, ...others.slice(place)];
}

/** The block has no brackets around it, but is read as if it had. */
function open(content: Uint8Array): { bytes: Uint8Array; root: EngineValue } {
  const bytes = made((writer) => {
    writer.text('<<');
    writer.put(content);
    writer.text('>>');
  });
  return { bytes, root: readEngineData(bytes) };
}

function withTexts(
  content: Uint8Array,
  { records }: PsdStructure,
  changed: ChangedTexts,
): Uint8Array {
  const { bytes, root } = open(content);
  const [fonts, frames, texts] = [FONTS, FRAMES, TEXTS].map((path) => listAt(root, ...path));
  if (!fonts || !frames || !texts) throw new PsdError('The list of all texts cannot be read');
  checkTexts(records, texts, changed);

  const splices: Splice[] = [];
  const names = fonts.map((font) => String(engineAt(font, '0', '0', '0')?.value));
  const added = {
    fonts: [] as Uint8Array[],
    frames: [] as Uint8Array[],
    texts: [] as Uint8Array[],
  };
  const fontAt = (name: string) => {
    const known = names.indexOf(name);
    if (known >= 0) return known;
    added.fonts.push(
      written('<< /0 << /99 /CoolTypeFont /0 << /0 ', engineText(name), ' /2 1 >> >> >>'),
    );
    return names.push(name) - 1;
  };
  const inOrder = [...changed].sort(([a], [b]) => textIndex(a)! - textIndex(b)!);
  for (const [record, { before, lengths, copyOf, down = 0 }] of inOrder) {
    const entry = texts[copyOf ?? textIndex(record)!];
    if (before !== undefined && entry) {
      const isSame = before === textOf(record) && !lengths;
      const changes = isSame ? [] : changeEntry(bytes, entry, before, textOf(record), lengths);
      const own = (listAt(entry, VIEW, '0') ?? []).map((place) => {
        const at = engineAt(place, '0');
        const old = at && frames[Number(at.value)];
        if (!old) throw new PsdError('The list of all texts cannot be read');
        return { at, old };
      });
      if (copyOf === undefined) {
        splices.push(...changes, ...(down ? own.flatMap(({ old }) => lowered(old, down)) : []));
        continue;
      }
      // Its lines stay in the same place of a frame that is its own.
      for (const { at, old } of own) {
        const number = written(String(frames.length + added.frames.length));
        changes.push({ start: at.start, end: at.end, bytes: number });
        added.frames.push(partOf(bytes, old, down ? lowered(old, down) : []));
      }
      added.texts.push(partOf(bytes, entry, changes));
    } else {
      const layer = readText(record);
      const frame = frames.length + added.frames.length;
      added.frames.push(frameOf(layer.box));
      added.texts.push(entryOf(layer, antiAliasOf(record), fontAt, frame));
    }
  }
  const append = (path: string[], items: Uint8Array[]) => {
    const end = engineAt(root, ...path)!.end - 1;
    if (items.length > 0)
      splices.push({ start: end, end, bytes: written(...items.flatMap((item) => [item, ' '])) });
  };
  append(FONTS, added.fonts);
  append(FRAMES, added.frames);
  append(TEXTS, added.texts);
  return spliced(bytes, splices).slice(2, -2);
}

/** Every text of the layers has to be in the block at its number, and say the same there. */
function checkTexts(
  records: readonly LayerRecord[],
  texts: readonly EngineValue[],
  changed: ChangedTexts,
): void {
  const seen = new Set<number>();
  let next = texts.length;
  const layers = records.filter((record) => blockOf(record, 'TySh'));
  const inOrder = layers
    .map((record) => ({ record, index: textIndex(record) ?? -1 }))
    .sort((a, b) => a.index - b.index);
  for (const { record, index } of inOrder) {
    const known = changed.get(record) ?? { before: textOf(record) };
    const source = texts[known.copyOf ?? index];
    const isNew = known.before === undefined || known.copyOf !== undefined;
    const isKnown =
      (!isNew || index === next++) &&
      (known.before === undefined || engineAt(source, MODEL, WORDS)?.value === known.before);
    if (!isKnown || seen.has(index)) throw new PsdError('The list of all texts is not up to date');
    seen.add(index);
  }
}

const written = (...parts: (string | Uint8Array)[]): Uint8Array =>
  made((writer) =>
    parts.forEach((part) => (typeof part === 'string' ? writer.text(part) : writer.put(part))),
  );

/** The bytes of one value with some changes inside of it. */
const partOf = (bytes: Uint8Array, { start, end }: EngineValue, changes: Splice[]): Uint8Array =>
  spliced(
    bytes.subarray(start, end),
    changes.map((change) => ({
      ...change,
      ...{ start: change.start - start, end: change.end - start },
    })),
  );

/** Changes the words and how long the runs are. The lines are left for Photoshop to lay out. */
function changeEntry(
  bytes: Uint8Array,
  entry: EngineValue,
  before: string,
  after: string,
  wanted?: readonly number[],
): Splice[] {
  const [model, view] = [engineAt(entry, MODEL), engineAt(entry, VIEW)];
  const lines = engineAt(view, LINES);
  const words = engineAt(model, WORDS);
  if (!lines || !words) throw new PsdError('The list of all texts cannot be read');
  const change = changeBetween(before, after);
  const starts = paragraphStarts(after);
  const splices: Splice[] = [
    { start: words.start, end: words.end, bytes: engineText(after) },
    { start: lines.start, end: lines.end, bytes: written('[ ]') },
  ];
  const counts = engineAt(view, LINE_COUNTS);
  if (counts) {
    const start = bytes.lastIndexOf('/'.charCodeAt(0), counts.start);
    splices.push({ start, end: counts.end, bytes: new Uint8Array() });
  }
  const setRuns = (name: string, runsFor: (lengths: number[]) => Run[]) => {
    const list = engineAt(model, name, '0');
    const items = listAt(model, name, '0');
    const lengths = items?.map((item) => Number(engineAt(item, '1')?.value));
    if (!list || !items || lengths?.reduce((all, length) => all + length, 0) !== before.length)
      throw new PsdError('The list of all texts cannot be read');
    const runs = runsFor(lengths).map(({ from, length }) => {
      const item = items[from]!;
      const { start, end } = engineAt(item, '1')!;
      return partOf(bytes, item, [{ start, end, bytes: written(String(length)) }]);
    });
    const all = written('[ ', ...runs.flatMap((run) => [run, ' ']), ']');
    splices.push({ start: list.start, end: list.end, bytes: all });
  };
  setRuns(PARAGRAPHS, (lengths) =>
    starts.map((start, index) => ({
      from: runAt(lengths, placeBefore(start, change)),
      length: (starts[index + 1] ?? after.length) - start,
    })),
  );
  setRuns(STYLES, (lengths) => runsAfter(lengths, change, wanted));
  return splices;
}
type Run = { from: number; length: number };

const decimals = (...values: number[]) => values.map(engineDecimal).join(' ');
const paint = (...values: number[]) =>
  `<< /99 /SimplePaint /0 << /0 1 /1 [ ${decimals(...values)} ] >> >>`;

/** Where the lines go: from a point on, or in a box, whose corners are written as curves. */
function frameOf(box: TextSides | undefined): Uint8Array {
  const settings = (kind: number) =>
    `/6 [ -${kind}.0 -${kind}.0 ] /11 << /4 -${kind} /18 -${kind}.0 /22 .025 >>`;
  if (!box) return written(`<< /0 << /2 << ${settings(1)} >> >> >>`);
  const { left, top, right, bottom } = box;
  const corners = [left, top, right, top, right, bottom, left, bottom, left, top];
  const places = Array.from({ length: 4 }, (_, side) => {
    const [x, y, toX, toY] = corners.slice(side * 2, side * 2 + 4) as [
      number,
      number,
      number,
      number,
    ];
    return decimals(x, y, x, y, toX, toY, toX, toY);
  });
  return written(`<< /0 << /1 << /0 [ ${places.join(' ')} ] >> /2 << /0 1 ${settings(2)} >> >> >>`);
}

/** Moves the lower corners of the box down. */
function lowered(frame: EngineValue, down: number): Splice[] {
  const heights = listAt(frame, '0', '1', '0')?.filter((_, index) => index % 2 === 1) ?? [];
  const lowest = Math.max(...heights.map(({ value }) => Number(value)));
  if (!Number.isFinite(lowest)) throw new PsdError('The box of a text cannot be read');
  return heights
    .filter(({ value }) => lowest - Number(value) < 0.01)
    .map(({ start, end }) => ({ start, end, bytes: written(engineDecimal(lowest + down)) }));
}

const JUSTIFICATIONS = { LEFT: 0, RIGHT: 1, CENTER: 2, JUSTIFIED: 3 } as const;

/** Runs have a name, which is empty for those that are no style of the document. */
const START = written('<< /0 << /0 << /0 ', engineText(''));

/** A new text as Photoshop describes it, but without the lines. */
function entryOf(
  { text, runs, align }: TextLayer,
  antiAlias: number,
  fontAt: (name: string) => number,
  frame: number,
): Uint8Array {
  const words = `${text.replaceAll('\n', '\r')}\r`;
  const starts = paragraphStarts(words);
  const paragraph =
    `<< /0 ${JUSTIFICATIONS[align]} /1 0.0 /2 0.0 /3 0.0 /4 0.0 /5 0.0 /7 1.2 /8 0 /9 false ` +
    '/17 [ .8 1.0 1.33 ] /18 [ 0.0 0.0 0.0 ] /19 [ 1.0 1.0 1.0 ] /21 false /24 0 /25 0 ' +
    '/27 /nil /28 /nil /29 false /33 0 /35 1 /36 /nil /37 0 /40 2 >>';
  const paragraphs = starts.map((start, index) => {
    const length = (starts[index + 1] ?? words.length) - start;
    return written(START, ` /5 ${paragraph} /6 1 >> >> /1 ${length} >> `);
  });
  const styles = runs.map((run, index) => {
    const { font, size, leading, tracking, color, scale, isUpperCase } = run;
    const [r, g, b, a] = color;
    const style =
      `<< /0 ${fontAt(font)} /1 ${decimals(size)} /2 false /3 false /4 false ` +
      `/5 ${decimals(leading)} /6 ${decimals(scale[0])} /7 ${decimals(scale[1])} ` +
      `/8 ${Math.round(tracking)} /9 0.0 /11 1 /12 ${isUpperCase ? 2 : 0} /13 0 /14 0 /15 0 ` +
      '/16 0 /18 true /19 false /20 false /23 false /24 false /25 false /26 false /27 false ' +
      '/28 false /29 false /30 0 /31 false /32 false /33 false /35 1 /36 0.0 /37 2 /38 0 /39 0 ' +
      `/52 false /53 ${paint(a, r, g, b)} /54 ${paint(1, 0, 0, 0)} /68 0 /70 0 /72 0.0 ` +
      '/73 0.0 /75 false /85 0 /87 100.0 /88 false /92 0.0 >>';
    // The return at the end looks like what stands before it.
    const length = run.length + (index === runs.length - 1 ? 1 : 0);
    return written(START, ` /5 1 /6 ${style} >> >> /1 ${length} >> `);
  });
  return written(
    ...['<< /0 << /0 ', engineText(words), ' /5 << /0 [ ', ...paragraphs, '] >> '],
    ...['/6 << /0 [ ', ...styles, `] >> /10 << /0 ${antiAlias} /2 true >> >> `],
    ...['/1 << /4 << /0 8 /1 1 /2 0 /3 ', engineText('Photoshop'), ' >> '],
    `/0 [ << /0 ${frame} >> ] /2 [ ] >> >>`,
  );
}
