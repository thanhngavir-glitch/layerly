import { crop, PsdError, visibleBounds, type Pixels } from '@design-studio/psd-io';
import type {
  Matrix,
  PlacedPixels,
  TextFrames,
  TextLayer,
  TextRun,
  TextSides,
} from '@design-studio/psd-io/save';
import type { TextBlock, TextLook, TextShaper } from '@design-studio/renderer-api';
import { drawPixels } from './canvaskit.js';

/** Breaks texts into lines and draws them, with fonts that go by their PostScript names. */
export type TextPainter = Pick<
  TextShaper,
  'measure' | 'ink' | 'glyphs' | 'prepare' | 'missingFonts' | 'isReady'
> & { draw(canvas: any, block: TextBlock): void };

export type DrawnText = {
  pixels: PlacedPixels;
  frames: TextFrames;
  /** Where the box has to end, when it is too low for all lines. Photoshop would hide the last. */
  bottom?: number;
};

/** Enough for the soft edge around the letters. */
const MARGIN = 2;

/** Fonts of a text that cannot be drawn, because nobody gave their files to the app. */
export const missingFonts = (painter: TextPainter, text: TextLayer): string[] =>
  painter.missingFonts(blockOf(text));

/**
 * Draws a text of a PSD as Photoshop would, without the effects of its layer. Returns nothing
 * when no letter can be seen. Never draws with another font than the one that is asked for.
 */
export async function drawText(
  ck: any,
  painter: TextPainter,
  text: TextLayer,
): Promise<DrawnText | undefined> {
  const block = blockOf(text);
  await checkFonts(painter, block);
  const { x, y } = originOf(painter, text, block);
  const drawn = drawBlock(ck, painter, block, { x, y }, text.matrix);
  if (!drawn || !text.box) return drawn;
  const lowest = Math.max(...baselinesOf(painter, block)) + y;
  if (lowest <= text.box.bottom) return drawn;
  return { ...drawn, bottom: Math.ceil(y + painter.measure(block).height) };
}

/** Makes sure that the text is not drawn with fonts or signs that stand in for others. */
async function checkFonts(painter: TextPainter, block: TextBlock): Promise<void> {
  await painter.prepare(block);
  const missing = painter.missingFonts(block);
  if (missing.length > 0) throw new PsdError(`The font ${missing.join(', ')} is not available`);
  if (!painter.isReady(block)) throw new PsdError('A font of the text cannot be loaded');
  const unknown = painter
    .glyphs(block)
    .flatMap(({ glyphs }) => glyphs.filter(({ id }) => id === 0));
  if (unknown.length > 0)
    throw new PsdError(`The font has no sign for ${unknown.map(({ text }) => text).join(' ')}`);
}

const baselinesOf = (painter: TextPainter, block: TextBlock) =>
  painter.glyphs(block).flatMap(({ glyphs }) => glyphs.map(({ y }) => y));

/** Texts are measured in whole pixels, so a larger one tells the size of this one exactly. */
const ENLARGED = 64;
const enlarged = (block: TextBlock): TextBlock => ({
  ...block,
  runs: block.runs.map(({ length, look }) => {
    const [fontSize, letterSpacing] = [look.fontSize * ENLARGED, look.letterSpacing * ENLARGED];
    return { length, look: { ...look, fontSize, letterSpacing } };
  }),
  box: { width: block.box.width * ENLARGED, height: block.box.height * ENLARGED },
});

/**
 * Photoshop puts letter spacing behind each letter, but none at the end of a line. CanvasKit has
 * it at the end too, and moves half of it to the start of lines that begin at the left.
 */
function spacingOf({ runs, align }: TextBlock): { before: number; all: number } {
  const all = runs[0]!.look.letterSpacing;
  return { before: align === 'LEFT' || align === 'JUSTIFIED' ? all / 2 : 0, all };
}

/** How much further to the right lines start than they do in Photoshop. */
function insetOf(block: TextBlock): number {
  const { before, all } = spacingOf(block);
  return before - all * SHARES[block.align];
}

/** `origin` is where the corner of the shaped text is in the coordinates that the matrix is for. */
function drawBlock(
  ck: any,
  painter: TextPainter,
  block: TextBlock,
  { x, y }: { x: number; y: number },
  matrix: Matrix,
): DrawnText | undefined {
  const large = enlarged(block);
  const ink = painter.ink(large);
  if (!ink) return undefined;
  const size = painter.measure(large);
  const placed = (left: number, top: number, width: number, height: number): TextSides => ({
    ...{ left: left / ENLARGED + x, top: top / ENLARGED + y },
    ...{ right: (left + width) / ENLARGED + x, bottom: (top + height) / ENLARGED + y },
  });
  // Lines are aligned in a width of whole pixels.
  const share = block.wraps ? 0 : SHARES[block.align];
  const width = Math.max(painter.measure(block).width, block.box.width) * ENLARGED;
  const moved = (width - Math.max(size.width, large.box.width)) * share;
  const start = (width - size.width) * share;
  const { before, all: spacing } = spacingOf(large);
  const frames: TextFrames = {
    bounds: placed(start + before, 0, size.width - spacing, size.height),
    ink: placed(ink.x + moved, ink.y, ink.width, ink.height),
  };
  const area = boxAround(frames.ink, matrix);
  const [a, b, c, d, e, f] = matrix;
  const paint = (shown: TextBlock) =>
    drawPixels(ck, area, (canvas) => {
      canvas.concat([a, c, e, b, d, f, 0, 0, 1]);
      canvas.translate(x, y);
      painter.draw(canvas, shown);
    });
  const all = withCoverage(paint(block), paint(inGrey(block)), block.runs[0]!.look.color);
  const seen = visibleBounds(all);
  if (!seen) return undefined;
  return { pixels: { ...crop(all, seen), x: area.x + seen.x, y: area.y + seen.y }, frames };
}

/**
 * CanvasKit draws dark letters thinner and light ones thicker than they are, and only a middle
 * grey as Photoshop does. So grey letters tell how much of a pixel is covered.
 */
const inGrey = (block: TextBlock): TextBlock => ({
  ...block,
  runs: block.runs.map(({ length, look }) => ({
    ...{ length, look: { ...look, color: [0.5, 0.5, 0.5, look.color[3]] } },
  })),
});

/** `color` is for the faint pixels at an edge that only the other drawing has. */
function withCoverage(colored: Pixels, grey: Pixels, color: TextLook['color']): Pixels {
  const { data } = colored;
  const faint = color.slice(0, 3).map((part) => part * 255);
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3] === 0) data.set(faint, at);
    data[at + 3] = grey.data[at + 3]!;
  }
  return colored;
}

export type DesignText = {
  /** As the design file describes it for drawing. */
  block: TextBlock;
  /** Leads from the corner of the layer to the document. */
  matrix: Matrix;
  /** Finds the PostScript name of a font. */
  fontName?: (family: string, weight: number) => string;
};

/**
 * Turns a text of a design file into one for Photoshop, with its pixels. The first line starts at
 * the same place in both. Photoshop breaks the lines of a box on its own.
 */
export async function convertText(
  ck: any,
  painter: TextPainter,
  { block, matrix, fontName = bundledFontName }: DesignText,
): Promise<(DrawnText & { layer: TextLayer }) | undefined> {
  await checkFonts(painter, block);
  const baseline = firstBaseline(painter, block);
  const { width, height } = painter.measure(block);
  const [first] = block.runs.map(({ look }) => look) as [TextLook];
  const share = block.wraps ? 0 : SHARES[block.align];
  const down = block.wraps
    ? baseline - first.fontSize * heightOfD(painter, first.fontFamily, first.fontWeight)
    : baseline;
  const [a, b, c, d, e, f] = matrix;
  const across = Math.max(width, block.wraps ? 0 : block.box.width) * share + insetOf(block);
  const moved: Matrix = [a, b, c, d, a * across + c * down + e, b * across + d * down + f];
  const drawn = drawBlock(ck, painter, block, { x: -across, y: -down }, moved);
  if (!drawn) return undefined;
  const layer: TextLayer = {
    ...{ text: block.text, align: block.align, matrix: moved },
    runs: block.runs.map(({ length, look }) => ({
      ...{ length, size: look.fontSize, leading: look.fontSize * look.lineHeight },
      font: fontName(look.fontFamily, look.fontWeight),
      tracking: Math.round((look.letterSpacing / look.fontSize) * 1000),
      color: [...look.color],
      ...{ scale: [1, 1], isUpperCase: false, others: [] },
    })),
    ...(block.wraps && {
      box: { left: 0, top: 0, right: width, bottom: Math.max(height, block.box.height) - down },
    }),
  };
  return { ...drawn, layer };
}

const STYLES: Record<number, string> = {
  ...{ 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold' },
  ...{ 700: 'Bold', 800: 'ExtraBold', 900: 'Black' },
};

/** The names inside the font files that come with the app. */
export function bundledFontName(family: string, weight: number): string {
  const style = STYLES[weight];
  if (!style) throw new PsdError(`The font ${family} has no weight of ${weight}`);
  return `${family.replaceAll(' ', '')}-${style}`;
}

const SHARES = { LEFT: 0, JUSTIFIED: 0, CENTER: 0.5, RIGHT: 1 } as const;

function blockOf({ text, runs: all, align, box }: TextLayer): TextBlock {
  // A style that has no letters left cannot be seen, so nothing about it matters.
  const seen = all.filter(({ length }) => length > 0);
  const runs = seen.length > 0 ? seen : all.slice(0, 1);
  if (runs.some(({ others, scale }) => others.length > 0 || scale[0] !== 1 || scale[1] !== 1))
    throw new PsdError('The text has settings that cannot be drawn');
  // Both break a line. They only differ in the space between paragraphs.
  const broken = text.replaceAll('\u0003', '\n');
  // Spaces at the end of a line count when Photoshop centres a point text.
  const shown = box
    ? broken
    : broken.replace(/ +(?=\n|$)/g, (spaces) => '\u00a0'.repeat(spaces.length));
  let at = 0;
  const written = runs.map(({ length, isUpperCase }) => {
    const part = shown.slice(at, (at += length));
    const upper = part.toUpperCase();
    return isUpperCase && upper.length === part.length ? upper : part;
  });
  return {
    text: written.join(''),
    runs: runs.map(({ length, font, size, leading, tracking, color }) => ({
      length,
      look: {
        ...{ fontFamily: font, fontWeight: 400, fontSize: size, color },
        ...{ lineHeight: leading / size, letterSpacing: (size * tracking) / 1000 },
      },
    })),
    ...{ align, verticalAlign: 'TOP', wraps: box !== undefined },
    box: { width: box ? box.right - box.left : 1, height: 1 },
  };
}

const firstBaseline = (painter: TextPainter, block: TextBlock) =>
  painter.glyphs(block)[0]?.glyphs[0]?.y ?? 0;

/** Where the corner of the shaped text is in the coordinates of the text. */
function originOf(painter: TextPainter, text: TextLayer, block: TextBlock) {
  const baseline = firstBaseline(painter, block);
  if (text.box) {
    const [{ font, size }] = text.runs as [TextRun];
    return {
      x: text.box.left - insetOf(block),
      y: text.box.top + size * heightOfD(painter, font) - baseline,
    };
  }
  // A point text hangs on the start, the middle or the end of its lines.
  const across = painter.measure(block).width * SHARES[text.align];
  return { x: -across - insetOf(block), y: -baseline };
}

/** In a box, the first line of Photoshop lies as deep as the letter d is high. For a size of 1. */
function heightOfD(painter: TextPainter, fontFamily: string, fontWeight = 400): number {
  const size = 1000;
  const look: TextLook = {
    ...{ fontFamily, fontWeight, fontSize: size, lineHeight: 1.2, letterSpacing: 0 },
    color: [0, 0, 0, 1],
  };
  const letter: TextBlock = {
    ...{ text: 'd', runs: [{ length: 1, look }], align: 'LEFT', verticalAlign: 'TOP' },
    ...{ wraps: false, box: { width: 1, height: 1 } },
  };
  return (firstBaseline(painter, letter) - (painter.ink(letter)?.y ?? 0)) / size;
}

function boxAround(
  { left, top, right, bottom }: TextSides,
  [a, b, c, d, e, f]: TextLayer['matrix'],
) {
  const corners = [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ].map(([x, y]) => [a * x! + c * y! + e, b * x! + d * y! + f] as const);
  const [across, down] = [0, 1].map((axis) => corners.map((corner) => corner[axis]!));
  const [x, y] = [across!, down!].map((side) => Math.floor(Math.min(...side)) - MARGIN);
  const [right2, bottom2] = [across!, down!].map((side) => Math.ceil(Math.max(...side)) + MARGIN);
  return { x: x!, y: y!, width: right2! - x!, height: bottom2! - y! };
}
