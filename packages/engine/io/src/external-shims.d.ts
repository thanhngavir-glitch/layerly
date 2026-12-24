/** The part of PDFKit that is used here. It comes without types. */
declare module 'pdfkit' {
  export type PdfReference = { data: Record<string, unknown>; end(): void };
  export type PdfFont = {
    id: string;
    scale: number;
    font: { getGlyph(id: number): { advanceWidth: number } };
    widths: number[];
    unicode: number[][];
    subset: { includeGlyph(id: number): number };
    ref(): PdfReference;
  };
  type Options = { size: [number, number]; margin: number; font: null; info: Record<string, string> };
  export default class PDFDocument {
    constructor(options: Options);
    page: {
      content: PdfReference;
      resources: PdfReference;
      fonts: Record<string, PdfReference>;
      ext_gstates: Record<string, PdfReference>;
      xobjects: Record<string, PdfReference>;
    };
    ref(data: Record<string, unknown>): PdfReference;
    addContent(data: string): this;
    save(): this;
    restore(): this;
    transform(a: number, b: number, c: number, d: number, e: number, f: number): this;
    moveTo(x: number, y: number): this;
    lineTo(x: number, y: number): this;
    quadraticCurveTo(cx: number, cy: number, x: number, y: number): this;
    bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number): this;
    closePath(): this;
    rect(x: number, y: number, width: number, height: number): this;
    clip(rule?: 'even-odd'): this;
    fill(rule?: 'even-odd'): this;
    stroke(): this;
    fillColor(color: [number, number, number]): this;
    strokeColor(color: [number, number, number]): this;
    opacity(opacity: number): this;
    lineWidth(width: number): this;
    lineCap(cap: 'butt' | 'round' | 'square'): this;
    lineJoin(join: 'miter' | 'round' | 'bevel'): this;
    miterLimit(limit: number): this;
    registerFont(name: string, bytes: Uint8Array): this;
    font(name: string): this;
    _font: PdfFont;
    openImage(bytes: Uint8Array): object;
    image(image: object, x: number, y: number, size: { width: number; height: number }): this;
    end(): void;
  }
}
declare module 'pdfkit/output' {
  export function toBytes(document: object): Promise<Uint8Array>;
}
