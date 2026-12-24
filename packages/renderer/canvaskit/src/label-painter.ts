import type { Rgba } from '@design-studio/renderer-api';

export type LabelFonts = { regular: ArrayBuffer[]; bold: ArrayBuffer[] };
type Face = { typeface: any; font: any };
type Run = { glyphs: number[]; positions: number[]; font: any };
type Layout = { runs: Run[]; width: number; missing: boolean };

export const LABEL_SIZE = 11;
const ELLIPSIS = '…';
const CACHE_LIMIT = 500;

/**
 * Draws one-line labels. The fonts are split by script, so each character uses the first font that
 * has it. Text in a script that none of them covers is drawn with the browser's own fonts.
 */
export class LabelPainter {
  private readonly faces: Record<'regular' | 'bold', Face[]>;
  private readonly layouts = new Map<string, Layout>();
  private readonly images = new Map<string, { image: any; width: number; height: number }>();
  private readonly paint: any;

  constructor(
    private readonly ck: any,
    fonts: LabelFonts,
  ) {
    const load = (files: ArrayBuffer[]): Face[] =>
      files.flatMap((bytes) => {
        const typeface = ck.Typeface.MakeFreeTypeFaceFromData(bytes);
        if (!typeface) return [];
        const font = new ck.Font(typeface, LABEL_SIZE);
        font.setSubpixel(true);
        return [{ typeface, font }];
      });
    this.faces = { regular: load(fonts.regular), bold: load(fonts.bold) };
    this.paint = new ck.Paint();
    this.paint.setAntiAlias(true);
  }

  measure(text: string, bold = false): number {
    const layout = this.layout(text, bold);
    return layout.missing ? this.measureWithBrowser(text, bold) : layout.width;
  }

  /** Shortens the text so that it fits, marking the cut with an ellipsis. */
  fit(text: string, maxWidth: number, bold = false): string {
    if (this.measure(text, bold) <= maxWidth) return text;
    const characters = [...text];
    let low = 0;
    let high = characters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const candidate = characters.slice(0, middle).join('') + ELLIPSIS;
      if (this.measure(candidate, bold) <= maxWidth) low = middle;
      else high = middle - 1;
    }
    return low > 0 ? characters.slice(0, low).join('').trimEnd() + ELLIPSIS : '';
  }

  /** `middle` is the vertical centre of the text. */
  draw(
    canvas: any,
    text: string,
    x: number,
    middle: number,
    color: Rgba,
    bold: boolean,
    pixelRatio: number,
  ): void {
    if (!text) return;
    const layout = this.layout(text, bold);
    if (layout.missing) {
      this.drawWithBrowser(canvas, text, x, middle, color, bold, pixelRatio);
      return;
    }
    this.paint.setColor(this.ck.Color4f(...color));
    // Capitals are about 0.73 em tall in Inter, which centres the visible letters.
    const baseline = middle + LABEL_SIZE * 0.365;
    for (const run of layout.runs)
      canvas.drawGlyphs(run.glyphs, run.positions, x, baseline, run.font, this.paint);
  }

  dispose(): void {
    for (const { image } of this.images.values()) image.delete();
    for (const { font, typeface } of [...this.faces.regular, ...this.faces.bold]) {
      font.delete();
      typeface.delete();
    }
    this.paint.delete();
  }

  private layout(text: string, bold: boolean): Layout {
    const key = `${bold ? 'b' : 'r'}:${text}`;
    const known = this.layouts.get(key);
    if (known) return known;
    const faces = bold ? this.faces.bold : this.faces.regular;
    const layout: Layout = { runs: [], width: 0, missing: faces.length === 0 };
    for (const character of text.normalize('NFC')) {
      const face = faces.find(({ typeface }) => typeface.getGlyphIDs(character)[0] !== 0);
      if (!face) {
        layout.missing = true;
        break;
      }
      const glyph = face.typeface.getGlyphIDs(character)[0]!;
      let run = layout.runs[layout.runs.length - 1];
      if (!run || run.font !== face.font) {
        run = { glyphs: [], positions: [], font: face.font };
        layout.runs.push(run);
      }
      run.glyphs.push(glyph);
      run.positions.push(layout.width, 0);
      layout.width += face.font.getGlyphWidths([glyph])[0]!;
    }
    if (this.layouts.size >= CACHE_LIMIT) this.layouts.clear();
    this.layouts.set(key, layout);
    return layout;
  }

  private browserFont(bold: boolean, scale: number): string {
    return `${bold ? 600 : 500} ${LABEL_SIZE * scale}px Inter, system-ui, sans-serif`;
  }

  private measureWithBrowser(text: string, bold: boolean): number {
    if (typeof document === 'undefined') return text.length * LABEL_SIZE * 0.6;
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = this.browserFont(bold, 1);
    return context.measureText(text).width;
  }

  private drawWithBrowser(
    canvas: any,
    text: string,
    x: number,
    middle: number,
    color: Rgba,
    bold: boolean,
    pixelRatio: number,
  ): void {
    if (typeof document === 'undefined') return;
    const key = [text, bold, pixelRatio, ...color].join('|');
    let entry = this.images.get(key);
    if (!entry) {
      const width = Math.ceil(this.measureWithBrowser(text, bold)) + 2;
      const height = LABEL_SIZE * 2;
      const surface = document.createElement('canvas');
      surface.width = width * pixelRatio;
      surface.height = height * pixelRatio;
      const context = surface.getContext('2d')!;
      context.font = this.browserFont(bold, pixelRatio);
      context.textBaseline = 'middle';
      const [r, g, b, a] = color;
      context.fillStyle = `rgb(${r * 255} ${g * 255} ${b * 255} / ${a})`;
      context.fillText(text, 0, surface.height / 2);
      if (this.images.size >= CACHE_LIMIT) {
        for (const { image } of this.images.values()) image.delete();
        this.images.clear();
      }
      entry = { image: this.ck.MakeImageFromCanvasImageSource(surface), width, height };
      this.images.set(key, entry);
    }
    const { image, width, height } = entry;
    canvas.drawImageRect(
      image,
      this.ck.LTRBRect(0, 0, width * pixelRatio, height * pixelRatio),
      this.ck.XYWHRect(x, middle - height / 2, width, height),
      this.paint,
    );
  }
}
