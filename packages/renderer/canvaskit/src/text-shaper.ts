import { unionRects, type Point, type Rect, type Size } from '@design-studio/geometry';
import type { GlyphRun, TextBlock, TextLine, TextLook, TextShaper } from '@design-studio/renderer-api';
import { FontLibrary, type FontOptions } from './font-library.js';

type Metrics = {
  startIndex: number;
  endIndex: number;
  endExcludingWhitespaces: number;
  ascent: number;
  descent: number;
  baseline: number;
  height: number;
  left: number;
  width: number;
};
type Layout = {
  paragraph: any;
  metrics: Metrics[];
  size: Size;
  /** Where the text starts below the top of its box. */
  top: number;
  isReady: boolean;
};

/** `width` and `height` are in pixels, `box` is in the units of the text. */
export type GlyphPicture = { bytes: Uint8Array; width: number; height: number; box: Rect };

const UNLIMITED = 1e6;
const CACHE_LIMIT = 2000;
/** Gives an empty last line its height. It has no width and is never part of a position. */
const PLACEHOLDER = '\u200B';
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Shapes text with the paragraph module of CanvasKit. */
export class ParagraphShaper implements TextShaper {
  readonly fonts: FontLibrary;
  private readonly layouts = new Map<string, Layout>();

  constructor(
    private readonly ck: any,
    fonts: FontOptions,
    read: (url: string) => Promise<ArrayBuffer>,
    onFontsChanged: () => void,
  ) {
    this.fonts = new FontLibrary(ck, fonts, read, () => {
      this.clear();
      onFontsChanged();
    });
  }

  measure(block: TextBlock): Size {
    return { ...this.layout(block).size };
  }

  lines(block: TextBlock): TextLine[] {
    const { metrics, top } = this.layout(block);
    const { length } = block.text;
    return metrics.map((line) => ({
      start: Math.min(length, line.startIndex),
      end: Math.min(length, Math.max(line.startIndex, line.endExcludingWhitespaces)),
      top: top + line.baseline - line.ascent,
      bottom: top + line.baseline + line.descent,
    }));
  }

  caret(block: TextBlock, index: number): { x: number; top: number; bottom: number } {
    const layout = this.layout(block);
    const { text } = block;
    const line = lineOf(layout.metrics, index);
    const [top, bottom] = [
      layout.top + line.baseline - line.ascent,
      layout.top + line.baseline + line.descent,
    ];
    const at = { top, bottom };
    if (index > line.startIndex) {
      const [start, end] = clusterBefore(text, index);
      const rect = this.rects(layout, start, end).at(-1);
      if (rect) return { x: rect.x + rect.width, ...at };
    }
    if (index < text.length && text[index] !== '\n') {
      const rect = this.rects(layout, index, clusterAfter(text, index))[0];
      if (rect) return { x: rect.x, ...at };
    }
    return { x: line.left, ...at };
  }

  selection(block: TextBlock, start: number, end: number): Rect[] {
    if (end <= start) return [];
    const layout = this.layout(block);
    return this.rects(layout, start, end).map((rect) => ({ ...rect, y: rect.y + layout.top }));
  }

  indexAt(block: TextBlock, { x, y }: Point): number {
    const layout = this.layout(block);
    const { text } = block;
    const { metrics } = layout;
    const inside = y - layout.top;
    const line =
      metrics.find(({ baseline, descent }) => inside < baseline + descent) ?? metrics.at(-1)!;
    const middle = line.baseline - line.ascent + line.height / 2;
    const { pos } = layout.paragraph.getGlyphPositionAtCoordinate(x, middle) as { pos: number };
    // Behind the end of a line lies the start of the next one, which is elsewhere on the canvas.
    const isLast = line === metrics.at(-1);
    const next = isLast ? text.length : line.endIndex;
    let index = Math.max(line.startIndex, Math.min(pos, next));
    if (!isLast && index === next && /\s/.test(text[next - 1] ?? '')) index = next - 1;
    if (text[index] === '\n' || index === 0 || index >= text.length) return Math.min(index, text.length);
    const [start, end] = clusterBefore(text, index);
    return end === index ? index : start;
  }

  ink(block: TextBlock): Rect | undefined {
    const { ck } = this;
    const { paragraph, top } = this.layout(block);
    const boxes: Rect[] = [];
    for (const { runs } of paragraph.getShapedLines() as ShapedLine[])
      for (const { typeface, size, glyphs, positions } of runs) {
        const font = new ck.Font(typeface, size);
        const bounds = font.getGlyphBounds(glyphs) as Float32Array;
        for (let index = 0; index < glyphs.length; index += 1) {
          const [left, up, right, down] = bounds.subarray(index * 4, index * 4 + 4);
          if (right! <= left! || down! <= up!) continue;
          const [x, y] = [positions[index * 2]!, positions[index * 2 + 1]! + top];
          boxes.push({ x: x + left!, y: y + up!, width: right! - left!, height: down! - up! });
        }
        font.delete();
        typeface.delete?.();
      }
    const ink = unionRects(boxes);
    if (!ink) return undefined;
    const [x, y] = [Math.floor(ink.x), Math.floor(ink.y)];
    return { x, y, width: Math.ceil(ink.x + ink.width) - x, height: Math.ceil(ink.y + ink.height) - y };
  }

  glyphs(block: TextBlock): GlyphRun[] {
    const { paragraph, top } = this.layout(block);
    const bytes = new TextEncoder().encode(block.text);
    const decode = new TextDecoder();
    const looks = byOffset(block);
    const runs: (GlyphRun & { look: TextLook })[] = [];
    const lines = paragraph.getShapedLines() as ShapedLine[];
    const offsets = lines.flatMap((line) => line.runs.flatMap((run) => [...run.offsets]));
    const starts = [...new Set(offsets)].sort((a, b) => a - b);
    const seen = new Set<number>();
    for (const line of lines)
      for (const run of line.runs) {
        const family = run.typeface.getFamilyName() as string;
        run.glyphs.forEach((id, index) => {
          const offset = run.offsets[index]!;
          const look = looks(offset);
          if (!look) return;
          let last = runs.at(-1);
          if (last?.look !== look || last.fontFamily !== family) {
            last = {
              look,
              fontFamily: family,
              fontWeight: this.fonts.source(family, look.fontWeight)?.weight ?? look.fontWeight,
              fontSize: run.size,
              color: look.color,
              glyphs: [],
            };
            runs.push(last);
          }
          // Glyphs with the same offset belong to one sign, and the first one stands for it.
          const end = starts[starts.indexOf(offset) + 1] ?? bytes.length;
          const sign = seen.has(offset) ? '' : decode.decode(bytes.subarray(offset, end)).trimEnd() || ' ';
          seen.add(offset);
          last.glyphs.push({
            id,
            x: run.positions[index * 2]!,
            y: run.positions[index * 2 + 1]! + top,
            text: sign,
          });
        });
        run.typeface.delete?.();
      }
    return runs.map(({ fontFamily, fontWeight, fontSize, color, glyphs }) => ({
      fontFamily,
      fontWeight,
      fontSize,
      color,
      glyphs,
    }));
  }

  /** A sign from a colour font as a picture. `box` is measured from where the sign is placed. */
  glyphPicture(family: string, weight: number, size: number, id: number): GlyphPicture | undefined {
    const { ck } = this;
    const file = this.fonts.file(family, weight);
    const typeface = file && ck.Typeface.MakeFreeTypeFaceFromData(file);
    if (!typeface) return undefined;
    const scale = Math.max(1, Math.min(4, 512 / size));
    const font = new ck.Font(typeface, size * scale);
    const [left, top, right, bottom] = font.getGlyphBounds([id]) as Float32Array;
    const [x, y] = [Math.floor(left!) - 1, Math.floor(top!) - 1];
    const [width, height] = [Math.ceil(right!) + 1 - x, Math.ceil(bottom!) + 1 - y];
    const surface = ck.MakeSurface(width, height);
    const canvas = surface.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    const paint = new ck.Paint();
    canvas.drawGlyphs([id], [0, 0], -x, -y, font, paint);
    surface.flush();
    const image = surface.makeImageSnapshot();
    const bytes = image.encodeToBytes(ck.ImageFormat.PNG, 100) as Uint8Array;
    for (const used of [image, paint, font, typeface]) used.delete();
    surface.dispose();
    const box = { x: x / scale, y: y / scale, width: width / scale, height: height / scale };
    return { bytes: new Uint8Array(bytes), width, height, box };
  }

  isReady(block: TextBlock): boolean {
    return this.layout(block).isReady;
  }

  async prepare(block: TextBlock): Promise<void> {
    const wanted = block.runs.flatMap(({ look }) =>
      this.fonts.chain(look.fontFamily).map((family) => this.fonts.load(family, look.fontWeight)),
    );
    await Promise.all(wanted);
  }

  loadDefault(): Promise<void> {
    return this.fonts.loadDefault();
  }

  missingFonts({ runs }: TextBlock): string[] {
    const families = new Set(runs.map(({ look }) => look.fontFamily));
    return [...families].filter((family) => !this.fonts.has(family));
  }

  draw(canvas: any, block: TextBlock): void {
    const { paragraph, top } = this.layout(block);
    canvas.drawParagraph(paragraph, 0, top);
  }

  dispose(): void {
    this.clear();
    this.fonts.dispose();
  }

  private clear(): void {
    for (const { paragraph } of this.layouts.values()) paragraph.delete();
    this.layouts.clear();
  }

  private rects(layout: Layout, start: number, end: number): Rect[] {
    const { ck } = this;
    const found = layout.paragraph.getRectsForRange(
      start,
      end,
      ck.RectHeightStyle.Max,
      ck.RectWidthStyle.Tight,
    ) as { rect: Float32Array }[];
    return found.map(({ rect: [left, top, right, bottom] }) => ({
      x: left!,
      y: top!,
      width: right! - left!,
      height: bottom! - top!,
    }));
  }

  private layout(block: TextBlock): Layout {
    const key = JSON.stringify(block);
    const known = this.layouts.get(key);
    if (known) {
      // The least recently used layouts come first and are dropped first.
      this.layouts.delete(key);
      this.layouts.set(key, known);
      return known;
    }
    for (const [old, { paragraph }] of this.layouts) {
      if (this.layouts.size < CACHE_LIMIT) break;
      paragraph.delete();
      this.layouts.delete(old);
    }
    const layout = this.shape(block);
    this.layouts.set(key, layout);
    return layout;
  }

  private shape(block: TextBlock): Layout {
    const { ck, fonts } = this;
    const { text, runs, align, box, wraps } = block;
    const builder = ck.ParagraphBuilder.MakeFromFontProvider(
      new ck.ParagraphStyle({
        textAlign: {
          LEFT: ck.TextAlign.Left,
          CENTER: ck.TextAlign.Center,
          RIGHT: ck.TextAlign.Right,
          JUSTIFIED: ck.TextAlign.Justify,
        }[align],
        textStyle: this.style(runs[0]!.look),
        applyRoundingHack: false,
      }),
      fonts.provider,
    );
    let isReady = true;
    let start = 0;
    for (const { length, look } of runs) {
      for (const family of fonts.chain(look.fontFamily)) {
        if (fonts.isLoaded(family, look.fontWeight)) continue;
        void fonts.load(family, look.fontWeight);
        isReady = false;
      }
      builder.pushStyle(this.style(look));
      builder.addText(text.slice(start, start + length));
      start += length;
    }
    if (!text || text.endsWith('\n')) builder.addText(PLACEHOLDER);
    const paragraph = builder.build();
    builder.delete();
    paragraph.layout(UNLIMITED);
    const natural = Math.ceil(paragraph.getMaxIntrinsicWidth() - 0.01);
    paragraph.layout(wraps ? box.width : Math.max(1, natural, box.width));
    const size = {
      width: wraps ? box.width : Math.max(1, natural),
      height: Math.ceil(paragraph.getHeight() - 0.01),
    };
    const unresolved = paragraph.unresolvedCodepoints() as number[];
    if (isReady && unresolved.length > 0 && fonts.loadLastResort()) isReady = false;
    const spare = box.height - size.height;
    const { verticalAlign } = block;
    const top = verticalAlign === 'TOP' ? 0 : verticalAlign === 'CENTER' ? spare / 2 : spare;
    const metrics = paragraph.getLineMetrics() as Metrics[];
    if (metrics.length === 0) metrics.push(emptyLine(runs[0]!.look));
    return { paragraph, metrics, size, top, isReady };
  }

  private style(look: TextLook): any {
    const { ck } = this;
    return new ck.TextStyle({
      color: ck.Color4f(...look.color),
      fontFamilies: this.fonts.chain(look.fontFamily),
      fontSize: look.fontSize,
      fontStyle: { weight: { value: look.fontWeight } },
      heightMultiplier: look.lineHeight,
      halfLeading: true,
      letterSpacing: look.letterSpacing,
    });
  }
}

/** Stands in when not a single font could be loaded. */
function emptyLine({ fontSize, lineHeight }: TextLook): Metrics {
  const height = fontSize * lineHeight;
  const [ascent, descent] = [height * 0.8, height * 0.2];
  const range = { startIndex: 0, endIndex: 0, endExcludingWhitespaces: 0 };
  return { ...range, ascent, descent, baseline: ascent, height, left: 0, width: 0 };
}

type ShapedLine = {
  runs: { typeface: any; size: number; glyphs: Uint16Array; positions: Float32Array; offsets: Uint32Array }[];
};

/** Finds the look of a character by its position in UTF-8, which is how glyphs refer to the text. */
function byOffset({ text, runs }: TextBlock): (offset: number) => TextLook | undefined {
  const encoder = new TextEncoder();
  const ends: { end: number; look: TextLook }[] = [];
  let [start, end] = [0, 0];
  for (const { length, look } of runs) {
    end += encoder.encode(text.slice(start, start + length)).length;
    start += length;
    ends.push({ end, look });
  }
  return (offset) => ends.find((run) => offset < run.end)?.look;
}

function lineOf(metrics: Metrics[], index: number): Metrics {
  let found = metrics[0]!;
  for (const line of metrics) if (line.startIndex <= index) found = line;
  return found;
}

/** The start and end of what a reader sees as one character. */
function clusterBefore(text: string, index: number): [number, number] {
  const from = Math.max(0, text.lastIndexOf('\n', index - 1) + 1);
  const part = text.slice(from);
  const cluster = graphemes.segment(part).containing(Math.max(0, index - from - 1));
  if (!cluster) return [Math.max(0, index - 1), index];
  return [from + cluster.index, from + cluster.index + cluster.segment.length];
}

function clusterAfter(text: string, index: number): number {
  const cluster = graphemes.segment(text.slice(index)).containing(0);
  return index + (cluster?.segment.length ?? 1);
}
