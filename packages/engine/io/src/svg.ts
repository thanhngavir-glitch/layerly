import {
  applyMatrix,
  identityMatrix,
  placeImage,
  type Matrix,
  type PathData,
} from '@design-studio/geometry';
import type { GlyphRun, ImageFill, Paint, RenderNode, Rgba } from '@design-studio/renderer-api';
import { create, type Font } from 'fontkit';
import {
  dashOf,
  outlineOf,
  strokePlan,
  walk,
  type ExportAssets,
  type ExportPicture,
  type ExportSource,
  type ExportWarning,
} from './source.js';

const COMMANDS: Record<string, string> = {
  moveTo: 'M',
  lineTo: 'L',
  quadraticCurveTo: 'Q',
  bezierCurveTo: 'C',
  closePath: 'Z',
};

/** Four digits are finer than anything that can be seen, also at 64 times the size. */
const number = (value: number) => String(Math.round(value * 10_000) / 10_000 || 0);
const numbers = (values: readonly number[]) => values.map(number).join(' ');
/** XML has no way to write most control characters. */
const escape = (text: string) =>
  [...text]
    .filter((sign) => sign >= ' ')
    .join('')
    .replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

function pathText({ commands }: PathData, matrix: Matrix = identityMatrix()): string {
  return commands
    .map(({ command, values }) => {
      const points: number[] = [];
      for (let index = 0; index < values.length; index += 2) {
        const { x, y } = applyMatrix(matrix, { x: values[index]!, y: values[index + 1]! });
        points.push(x, y);
      }
      return command + numbers(points);
    })
    .join('');
}

const matrixText = (matrix: Matrix) =>
  matrix.every((value, index) => value === identityMatrix()[index])
    ? ''
    : ` transform="matrix(${numbers(matrix.slice(0, 4))} ${numbers(matrix.slice(4))})"`;
const ruleText = (path: PathData, name = 'fill-rule') =>
  path.windingRule === 'EVENODD' ? ` ${name}="evenodd"` : '';

function colorText(attribute: 'fill' | 'stroke', [r, g, b, a]: Rgba, opacity = 1): string {
  const hex = [r, g, b]
    .map((value) => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0'))
    .join('');
  const alpha = a * opacity;
  return ` ${attribute}="#${hex}"${alpha < 1 ? ` ${attribute}-opacity="${number(alpha)}"` : ''}`;
}

function base64(bytes: Uint8Array): string {
  let text = '';
  // Longer argument lists overflow the stack.
  for (let start = 0; start < bytes.length; start += 0x8000)
    text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(text);
}

/** Writes layers as SVG. Letters become outlines, so the file looks the same without the fonts. */
export function writeSvg(
  { nodes, area, name }: ExportSource,
  assets: ExportAssets,
): { text: string; warnings: ExportWarning[] } {
  const defs: string[] = [];
  const body: string[] = [];
  const warnings = new Set<ExportWarning>();
  const images = new Map<string, string>();
  const fonts = new Map<string, Font | undefined>();
  let ids = 0;
  const define = (kind: string, write: (id: string) => string) => {
    const id = `${kind}${(ids += 1)}`;
    defs.push(write(id));
    return id;
  };
  const imageId = (key: string, { bytes, type, width, height }: ExportPicture) => {
    const known = images.get(key);
    if (known) return known;
    const id = define(
      'image',
      (id) =>
        `<image id="${id}" width="${width}" height="${height}" href="data:${type};base64,${base64(bytes)}"/>`,
    );
    images.set(key, id);
    return id;
  };

  /** A picture is cut out by `cut`, unless it is tiled, which works like a colour. */
  const pictureFill = (fill: ImageFill, path: PathData, opacity: number) => {
    const picture = assets.pictures.get(fill.hash);
    if (!picture) return void warnings.add('missing-picture');
    const image = imageId(fill.hash, picture);
    const placed = placeImage(fill, fill.box, picture);
    const alpha = opacity < 1 ? ` opacity="${number(opacity)}"` : '';
    if (fill.mode === 'TILE') {
      const { width, height } = picture;
      const pattern = define(
        'tile',
        (id) =>
          `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${number(width * placed[0])}" height="${number(height * placed[3])}"><use href="#${image}"${matrixText(placed)}/></pattern>`,
      );
      body.push(`<path d="${pathText(path)}"${ruleText(path)} fill="url(#${pattern})"${alpha}/>`);
      return;
    }
    const clip = define(
      'clip',
      (id) =>
        `<clipPath id="${id}"><path d="${pathText(path)}"${ruleText(path, 'clip-rule')}/></clipPath>`,
    );
    body.push(`<g clip-path="url(#${clip})"${alpha}><use href="#${image}"${matrixText(placed)}/></g>`);
  };

  const fillPath = (path: PathData, { color, opacity = 1, image }: Paint) => {
    if (image) return pictureFill(image, path, opacity);
    body.push(`<path d="${pathText(path)}"${ruleText(path)}${colorText('fill', color, opacity)}/>`);
  };

  const strokePath = (node: RenderNode) => {
    const { stroke } = node;
    if (!stroke) return;
    const plan = strokePlan(node, stroke);
    if (!plan.path || plan.width <= 0) return;
    const dash = dashOf(stroke.dash);
    const line =
      ` d="${pathText(plan.path)}" stroke-width="${number(plan.width)}"` +
      (stroke.cap === 'BUTT' ? '' : ` stroke-linecap="${stroke.cap.toLowerCase()}"`) +
      (stroke.join === 'MITER' ? '' : ` stroke-linejoin="${stroke.join.toLowerCase()}"`) +
      (dash.length > 0 ? ` stroke-dasharray="${numbers(dash)}"` : '');
    if (plan.clip) {
      const edge = node.path!;
      const { x, y, width, height } = reach(node);
      const shape = `<path d="${pathText(edge)}"${ruleText(edge)} fill="${plan.clip === 'INSIDE' ? '#fff' : '#000'}"/>`;
      const box = `x="${number(x)}" y="${number(y)}" width="${number(width)}" height="${number(height)}"`;
      const ground = plan.clip === 'INSIDE' ? '' : `<rect ${box} fill="#fff"/>`;
      const mask = define(
        'edge',
        (id) => `<mask id="${id}" maskUnits="userSpaceOnUse" ${box}>${ground}${shape}</mask>`,
      );
      body.push(`<g mask="url(#${mask})">`);
    }
    for (const { color, opacity = 1, image } of stroke.paints) {
      const picture = image && assets.pictures.get(image.hash);
      if (image && !picture) warnings.add('missing-picture');
      else if (image && picture) {
        const { x, y, width, height } = reach(node);
        const box = `x="${number(x)}" y="${number(y)}" width="${number(width)}" height="${number(height)}"`;
        const mask = define(
          'line',
          (id) =>
            `<mask id="${id}" maskUnits="userSpaceOnUse" ${box}><path${line} fill="none" stroke="#fff"/></mask>`,
        );
        body.push(`<g mask="url(#${mask})">`);
        pictureFill(image, rectangle(x, y, width, height), opacity);
        body.push('</g>');
      } else body.push(`<path${line} fill="none"${colorText('stroke', color, opacity)}/>`);
      if (stroke.head) fillPath(stroke.head, { color, opacity });
    }
    if (plan.clip) body.push('</g>');
  };

  const fontOf = ({ fontFamily, fontWeight }: GlyphRun): Font | undefined => {
    const key = `${fontFamily}/${fontWeight}`;
    if (!fonts.has(key)) {
      const file = assets.font(fontFamily, fontWeight);
      fonts.set(key, file && (create(file as never) as Font));
    }
    return fonts.get(key);
  };
  const drawGlyphs = (run: GlyphRun) => {
    const font = fontOf(run);
    if (!font) {
      warnings.add('emoji');
      for (const { id, x, y } of run.glyphs) {
        const picture = assets.glyphPicture(run, id);
        if (!picture) continue;
        const { box, width, height } = picture;
        const key = `${run.fontFamily}/${run.fontSize}/${id}`;
        const image = imageId(key, { ...picture, type: 'image/png' });
        const placed: Matrix = [box.width / width, 0, 0, box.height / height, x + box.x, y + box.y];
        body.push(`<use href="#${image}"${matrixText(placed)}/>`);
      }
      return;
    }
    const scale = run.fontSize / font.unitsPerEm;
    const outline = run.glyphs
      .map(({ id, x, y }) =>
        font
          .getGlyph(id)
          .path.commands.map(({ command, args }) => {
            const points = args.map((value, index) =>
              index % 2 ? y - value * scale : x + value * scale,
            );
            return COMMANDS[command]! + numbers(points);
          })
          .join(''),
      )
      .join('');
    if (outline) body.push(`<path d="${outline}"${colorText('fill', run.color)}/>`);
  };

  walk(nodes, {
    enter(scope) {
      if (scope.kind === 'opacity')
        return void body.push(`<g opacity="${number(scope.opacity)}">`);
      const { path, transform } = scope;
      const clip = define(
        'clip',
        (id) =>
          `<clipPath id="${id}"><path d="${pathText(path, transform)}"${ruleText(path, 'clip-rule')}/></clipPath>`,
      );
      body.push(`<g clip-path="url(#${clip})">`);
    },
    leave: () => void body.push('</g>'),
    draw(node) {
      const start = body.length;
      if (node.text) assets.glyphs(node.text).forEach(drawGlyphs);
      else {
        const outline = outlineOf(node);
        for (const paint of node.fills ?? []) if (outline) fillPath(outline, paint);
        strokePath(node);
      }
      if (body.length === start) return;
      body.splice(start, 0, `<g${matrixText(node.transform)}>`);
      body.push('</g>');
    },
  });

  const { x, y, width, height } = area;
  const text = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${number(width)}" height="${number(height)}" viewBox="0 0 ${numbers([width, height])}" fill="none">`,
    `<title>${escape(name)}</title>`,
    ...(defs.length > 0 ? ['<defs>', ...defs, '</defs>'] : []),
    // Some programs do not understand a view that starts anywhere else than at zero.
    `<g${matrixText([1, 0, 0, 1, -x, -y])}>`,
    ...body,
    '</g>',
    '</svg>\n',
  ].join('\n');
  return { text, warnings: [...warnings] };
}

function rectangle(x: number, y: number, width: number, height: number): PathData {
  const [right, bottom] = [x + width, y + height];
  return {
    windingRule: 'NONZERO',
    commands: [
      { command: 'M', values: [x, y] },
      { command: 'L', values: [right, y] },
      { command: 'L', values: [right, bottom] },
      { command: 'L', values: [x, bottom] },
      { command: 'Z', values: [] },
    ],
  };
}

/** A box in the coordinates of the layer that is certainly larger than its stroke. */
function reach(node: RenderNode): { x: number; y: number; width: number; height: number } {
  const { width, height } = node.paintBounds;
  // Rotation can only make the box in the world larger, and corners reach four times as far.
  const size = Math.hypot(width, height) + node.stroke!.width * 8 + 2;
  return { x: -size, y: -size, width: size * 3, height: size * 3 };
}
