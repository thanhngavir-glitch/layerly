// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./external-shims.d.ts" />
import { applyMatrix, identityMatrix, placeImage, type Matrix, type PathData } from '@design-studio/geometry';
import type { GlyphRun, ImageFill, Paint, RenderNode, Rgba } from '@design-studio/renderer-api';
import type { PdfReference } from 'pdfkit';
import {
  dashOf,
  outlineOf,
  strokePlan,
  walk,
  type ExportAssets,
  type ExportSource,
  type ExportWarning,
} from './source.js';

/** The canvas stops pointed corners here. PDF would let them grow longer. */
const MITER_LIMIT = 4;
const CAPS = { BUTT: 'butt', ROUND: 'round', SQUARE: 'square' } as const;
const JOINS = { MITER: 'miter', ROUND: 'round', BEVEL: 'bevel' } as const;
/** Larger than any page. */
const LIMIT = 1e6;
const number = (value: number) => String(Math.round(value * 100_000) / 100_000 || 0);

/** Writes layers as a PDF of one page. One unit is one point. Letters stay text. */
export async function writePdf(
  { nodes, area, name }: ExportSource,
  assets: ExportAssets,
): Promise<{ bytes: Uint8Array; warnings: ExportWarning[] }> {
  const [{ default: PDFDocument }, { toBytes }] = await Promise.all([
    import('pdfkit'),
    import('pdfkit/output'),
  ]);
  const doc = new PDFDocument({
    size: [area.width, area.height],
    margin: 0,
    font: null,
    info: { Title: name, Producer: 'Design Studio', Creator: 'Design Studio' },
  });
  const written = toBytes(doc);
  doc.transform(1, 0, 0, 1, -area.x, -area.y);
  const warnings = new Set<ExportWarning>();
  const images = new Map<string, object>();
  const fonts = new Set<string>();
  const outer: PdfReference[] = [];
  let names = 0;

  const trace = ({ commands }: PathData, matrix: Matrix = identityMatrix()) => {
    for (const { command, values } of commands) {
      const at: number[] = [];
      for (let index = 0; index < values.length; index += 2) {
        const { x, y } = applyMatrix(matrix, { x: values[index]!, y: values[index + 1]! });
        at.push(x, y);
      }
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = at;
      if (command === 'M') doc.moveTo(a, b);
      else if (command === 'L') doc.lineTo(a, b);
      else if (command === 'Q') doc.quadraticCurveTo(a, b, c, d);
      else if (command === 'C') doc.bezierCurveTo(a, b, c, d, e, f);
      else doc.closePath();
    }
  };
  const ruleOf = ({ windingRule }: PathData) =>
    windingRule === 'EVENODD' ? ('even-odd' as const) : undefined;
  const color = ([r, g, b]: Rgba): [number, number, number] => [r * 255, g * 255, b * 255];
  const within = (draw: () => void) => {
    doc.save();
    draw();
    doc.restore();
  };
  const imageOf = (key: string, bytes: Uint8Array) => {
    let image = images.get(key);
    if (!image) images.set(key, (image = doc.openImage(bytes)));
    return image;
  };

  /** From here on everything is drawn into a group of its own, in the current coordinates. */
  const openGroup = (box: [number, number, number, number]) => {
    const group = doc.ref({
      Type: 'XObject',
      Subtype: 'Form',
      BBox: box,
      Group: { Type: 'Group', S: 'Transparency', CS: 'DeviceRGB' },
      Resources: doc.page.resources,
    });
    outer.push(doc.page.content);
    doc.page.content = group;
  };
  const closeGroup = () => {
    const group = doc.page.content;
    group.end();
    doc.page.content = outer.pop()!;
    return group;
  };
  const drawGroup = (opacity = 1) => {
    const id = `Group${(names += 1)}`;
    doc.page.xobjects[id] = closeGroup();
    within(() => {
      doc.opacity(opacity);
      doc.addContent(`/${id} Do`);
    });
  };
  /** What is drawn next only shows where `draw` paints something. */
  const stencil = (draw: () => void) => {
    openGroup([-LIMIT, -LIMIT, LIMIT, LIMIT]);
    draw();
    const mask = doc.ref({
      Type: 'ExtGState',
      SMask: { Type: 'Mask', S: 'Alpha', G: closeGroup() },
    });
    mask.end();
    const id = `Mask${(names += 1)}`;
    doc.page.ext_gstates[id] = mask;
    doc.addContent(`/${id} gs`);
  };

  /** Fills whatever is clipped at the moment. `path` tells how far a tiled picture has to go. */
  const drawPicture = (fill: ImageFill, area: PathData, opacity: number) => {
    const picture = assets.pictures.get(fill.hash);
    if (!picture) return void warnings.add('missing-picture');
    const image = imageOf(fill.hash, picture.bytes);
    const [a, b, c, d, e, f] = placeImage(fill, fill.box, picture);
    const { width, height } = picture;
    doc.opacity(opacity);
    if (fill.mode !== 'TILE') {
      doc.transform(a, b, c, d, e, f);
      return void doc.image(image, 0, 0, { width, height });
    }
    const [tileWidth, tileHeight] = [width * a, height * d];
    const { left, top, right, bottom } = extent(area);
    for (let y = Math.floor(top / tileHeight) * tileHeight; y < bottom; y += tileHeight)
      for (let x = Math.floor(left / tileWidth) * tileWidth; x < right; x += tileWidth)
        doc.image(image, x, y, { width: tileWidth, height: tileHeight });
  };
  const fillPath = (path: PathData, { color: paint, opacity = 1, image }: Paint) =>
    within(() => {
      trace(path);
      if (image) {
        doc.clip(ruleOf(path));
        return drawPicture(image, path, opacity);
      }
      doc.opacity(paint[3] * opacity);
      doc.fillColor(color(paint)).fill(ruleOf(path));
    });

  const strokePath = (node: RenderNode) => {
    const { stroke } = node;
    if (!stroke) return;
    const plan = strokePlan(node, stroke);
    if (!plan.path || plan.width <= 0) return;
    const { path, width, clip } = plan;
    within(() => {
      if (clip) {
        trace(node.path!);
        // Everything but the inside of the outline.
        if (clip === 'OUTSIDE') {
          const { left, top, right, bottom } = extent(node.path!);
          const spare = width * 8;
          doc.rect(left - spare, top - spare, right - left + spare * 2, bottom - top + spare * 2);
        }
        doc.clip(clip === 'OUTSIDE' ? 'even-odd' : ruleOf(node.path!));
      }
      doc.lineWidth(width).lineCap(CAPS[stroke.cap]).lineJoin(JOINS[stroke.join]);
      doc.miterLimit(MITER_LIMIT);
      const dash = dashOf(stroke.dash);
      if (dash.length > 0) doc.addContent(`[${dash.map(number).join(' ')}] 0 d`);
      for (const { color: paint, opacity = 1, image } of stroke.paints) {
        within(() => {
          const line = (ink: Rgba) => {
            trace(path);
            doc.strokeColor(color(ink)).stroke();
          };
          if (image) {
            // PDF cannot stroke with a picture, so the line becomes a stencil for it.
            stencil(() => {
              doc.lineWidth(width).lineCap(CAPS[stroke.cap]).lineJoin(JOINS[stroke.join]);
              doc.miterLimit(MITER_LIMIT);
              if (dash.length > 0) doc.addContent(`[${dash.map(number).join(' ')}] 0 d`);
              line([0, 0, 0, 1]);
            });
            // A see-through picture has a mask of its own, which would replace the stencil.
            openGroup([-LIMIT, -LIMIT, LIMIT, LIMIT]);
            drawPicture(image, outset(path, width * MITER_LIMIT), opacity);
            return drawGroup();
          }
          doc.opacity(paint[3] * opacity);
          line(paint);
        });
        if (stroke.head) fillPath(stroke.head, { color: paint, opacity });
      }
    });
  };

  const drawGlyphs = (run: GlyphRun) => {
    const file = assets.font(run.fontFamily, run.fontWeight);
    if (!file) {
      warnings.add('emoji');
      for (const { id, x, y } of run.glyphs) {
        const picture = assets.glyphPicture(run, id);
        if (!picture) continue;
        const { box, bytes } = picture;
        const image = imageOf(`${run.fontFamily}/${run.fontSize}/${id}`, bytes);
        doc.image(image, x + box.x, y + box.y, { width: box.width, height: box.height });
      }
      return;
    }
    const key = `${run.fontFamily}/${run.fontWeight}`;
    if (!fonts.has(key)) {
      doc.registerFont(key, file);
      fonts.add(key);
    }
    doc.font(key);
    const font = doc._font;
    doc.page.fonts[font.id] = font.ref();
    within(() => {
      doc.opacity(run.color[3]);
      doc.fillColor(color(run.color));
      doc.addContent(`BT /${font.id} ${number(run.fontSize)} Tf`);
      for (const { id, x, y, text } of run.glyphs) {
        const code = include(font, id, text);
        // The page is turned upside down to start at the top, so letters are turned back.
        doc.addContent(`1 0 0 -1 ${number(x)} ${number(y)} Tm <${code}> Tj`);
      }
      doc.addContent('ET');
    });
  };

  walk(nodes, {
    enter(scope) {
      if (scope.kind === 'clip') {
        doc.save();
        trace(scope.path, scope.transform);
        doc.clip(ruleOf(scope.path));
        return;
      }
      // A group of its own, so that layers which cover each other do not shine through.
      const { x, y, width, height } = area;
      openGroup([x, y, x + width, y + height]);
    },
    leave(scope) {
      if (scope.kind === 'clip') return void doc.restore();
      drawGroup(scope.opacity);
    },
    draw(node) {
      within(() => {
        doc.transform(...node.transform);
        if (node.text) return assets.glyphs(node.text).forEach(drawGlyphs);
        const outline = outlineOf(node);
        for (const paint of node.fills ?? []) if (outline) fillPath(outline, paint);
        strokePath(node);
      });
    },
  });
  doc.end();
  return { bytes: await written, warnings: [...warnings] };
}

/** Adds a glyph to the part of the font that is stored, and returns its code there. */
function include(font: import('pdfkit').PdfFont, id: number, text: string): string {
  const code = font.subset.includeGlyph(id);
  font.widths[code] ??= font.font.getGlyph(id).advanceWidth * font.scale;
  // What a reader gets when copying the text.
  if (!font.unicode[code]?.length) font.unicode[code] = [...text].map((sign) => sign.codePointAt(0)!);
  return code.toString(16).padStart(4, '0');
}

function outset(path: PathData, by: number): PathData {
  const { left, top, right, bottom } = extent(path);
  const corners = [left - by, top - by, right + by, bottom + by];
  return { windingRule: 'NONZERO', commands: [{ command: 'M', values: corners }] };
}

function extent({ commands }: PathData): { left: number; top: number; right: number; bottom: number } {
  const values = commands.flatMap((each) => each.values);
  const xs = values.filter((_, index) => index % 2 === 0);
  const ys = values.filter((_, index) => index % 2 === 1);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}
