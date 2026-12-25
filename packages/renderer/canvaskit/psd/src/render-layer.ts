import { crop, unionRect, visibleBounds, type Pixels, type Rect } from '@design-studio/psd-io';
import type { LayerEffects, Rgb, SourceLayer, SourceMask } from '@design-studio/psd-io/read';
import { blendMode, drawExact, drawPixels, isolated, toImage, withPaint } from './canvaskit.js';
import { grow, shrink, type Coverage } from './stroke.js';

/** Pixels and where their top left corner is in the document. */
export type PlacedPixels = Pixels & { x: number; y: number };
export type RenderedLayer = {
  /** With mask, effects and opacity, cut to the pixels that can be seen. */
  picture?: PlacedPixels;
  /** The outline of the layer on its own, in the alpha channel. */
  shape?: PlacedPixels;
  frame: Rect;
};

/** Photoshop's softness is a size in pixels. These turn it into the sigma of a Gaussian blur. */
const SHADOW_SIGMA = 1 / 2;
const GLOW_SIGMA = 1 / 2.5;

export function renderLayer(ck: any, layer: SourceLayer, wantsShape = false): RenderedLayer {
  const { box, mask, effects, opacity, fillOpacity } = layer;
  const source = layer.read();
  if (!source) return { frame: box };
  const content: Pixels = { ...source, data: new Uint8ClampedArray(source.data) };
  const values = mask && { mask, bytes: mask.read() };
  if (values && !effects?.isMaskedAfterwards) applyMask(content, box, values);
  const placed = (pixels: Pixels, x: number, y: number): PlacedPixels | undefined => {
    const seen = visibleBounds(pixels);
    return seen && { ...crop(pixels, seen), x: x + seen.x, y: y + seen.y };
  };
  const shape = wantsShape ? placed(whiteOf(content), box.x, box.y) : undefined;

  let result = content;
  let area = box;
  if (effects && visibleBounds(content)) {
    area = outset(box, reachOf(effects));
    result = drawEffects(ck, content, layer, area, effects);
    if (values && effects.isMaskedAfterwards) applyMask(result, area, values);
    multiplyAlpha(result, opacity);
  } else multiplyAlpha(result, opacity * fillOpacity);
  const picture = placed(result, area.x, area.y);
  return { picture, shape, frame: unionRect(box, picture && rectOf(picture))! };
}

export function rectOf({ x, y, width, height }: Rect): Rect {
  return { x, y, width, height };
}

function outset({ x, y, width, height }: Rect, by: number): Rect {
  return { x: x - by, y: y - by, width: width + by * 2, height: height + by * 2 };
}

/** The value of a mask in the document, from 0 to 1. */
export function maskValue(mask: SourceMask, bytes: Uint8Array | undefined, x: number, y: number) {
  const { box, outside, density } = mask;
  const column = x - box.x;
  const row = y - box.y;
  const isInside = column >= 0 && row >= 0 && column < box.width && row < box.height;
  const value = bytes && isInside ? bytes[row * box.width + column]! : outside;
  return 1 - density * (1 - value / 255);
}

function applyMask(
  { width, height, data }: Pixels,
  area: Rect,
  { mask, bytes }: { mask: SourceMask; bytes: Uint8Array | undefined },
): void {
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4 + 3;
      if (data[at])
        data[at] = Math.round(data[at]! * maskValue(mask, bytes, area.x + x, area.y + y));
    }
}

function multiplyAlpha({ data }: Pixels, by: number): void {
  if (by >= 1) return;
  for (let at = 3; at < data.length; at += 4) data[at] = Math.round(data[at]! * by);
}

function whiteOf({ width, height, data }: Pixels): Pixels {
  const white = new Uint8ClampedArray(data.length).fill(255);
  for (let at = 3; at < data.length; at += 4) white[at] = data[at]!;
  return { width, height, data: white };
}

/** How far the effects can go beyond the layer. */
function reachOf({ shadows, glow, strokes }: LayerEffects): number {
  const blurred = (size: number, spread: number, sigma: number) =>
    size * spread + size * (1 - spread) * sigma * 3;
  return Math.ceil(
    Math.max(
      0,
      ...shadows.map(
        ({ dx, dy, size, spread }) =>
          Math.max(Math.abs(dx), Math.abs(dy)) + blurred(size, spread, SHADOW_SIGMA),
      ),
      glow ? blurred(glow.size, glow.spread, GLOW_SIGMA) : 0,
      ...strokes.map(({ size, position }) => outsidePart(size, position)),
    ) + 1,
  );
}

function outsidePart(size: number, position: string): number {
  return position === 'outside' ? size : position === 'center' ? size / 2 : 0;
}

/** Photoshop's order, from the back: shadows, glow, the layer, gradients, colors, strokes. */
function drawEffects(
  ck: any,
  content: Pixels,
  { box, fillOpacity, kind }: SourceLayer,
  area: Rect,
  effects: LayerEffects,
): Pixels {
  const { shadows, glow, strokes, colors, gradients } = effects;
  const image = toImage(ck, content);
  const solid = toImage(ck, opaque(content));
  const coverage = coverageIn(content, box, area);
  const drawLayer = (canvas: any, paint?: any) => drawExact(ck, canvas, image, box.x, box.y, paint);
  // The first effect of a kind is the topmost one, as in Photoshop's own list.
  const fromBack = <T>(list: readonly T[]) => [...list].reverse();

  const drawBehind = (canvas: any) => {
    for (const shadow of fromBack(shadows))
      isolated(ck, canvas, {}, () => {
        const { dx, dy, size, spread, color, opacity } = shadow;
        const sigma = size * (1 - spread) * SHADOW_SIGMA;
        drawBlurred(ck, canvas, coverage, area, {
          sigma,
          dx,
          dy,
          spread: size * spread,
          color,
          opacity,
        });
        if (shadow.isHiddenByLayer && fillOpacity < 1)
          withPaint(ck, { blend: ck.BlendMode.DstOut }, (paint) => drawLayer(canvas, paint));
      });
    if (glow)
      isolated(ck, canvas, {}, () => {
        const { size, spread, range, color, opacity } = glow;
        const sigma = size * (1 - spread) * GLOW_SIGMA;
        const strength = 1 / Math.max(0.01, range);
        drawBlurred(ck, canvas, coverage, area, {
          sigma,
          spread: size * spread,
          color,
          opacity,
          strength,
        });
        if (fillOpacity < 1)
          withPaint(ck, { blend: ck.BlendMode.DstOut }, (paint) => drawLayer(canvas, paint));
      });
    for (const { size, position, color, opacity } of fromBack(strokes)) {
      const outside = outsidePart(size, position);
      if (outside === 0) continue;
      isolated(ck, canvas, {}, () => {
        drawCoverage(ck, canvas, grow(coverage, outside), area, color, opacity);
        if (fillOpacity < 1)
          withPaint(ck, { blend: ck.BlendMode.DstOut }, (paint) => drawLayer(canvas, paint));
      });
    }
  };

  /** The layer with everything that stays within its outline. */
  const drawInside = (canvas: any) => {
    withPaint(ck, { alpha: fillOpacity }, (paint) =>
      drawExact(ck, canvas, solid, box.x, box.y, paint),
    );
    for (const gradient of fromBack(gradients)) drawGradient(ck, canvas, box, gradient);
    for (const { color, opacity, blend } of fromBack(colors))
      withPaint(ck, { blend: blendMode(ck, blend) }, (paint) => {
        paint.setColor(ck.Color4f(...color, opacity));
        canvas.drawRect(ck.XYWHRect(box.x, box.y, box.width, box.height), paint);
      });
    for (const { size, position, color, opacity, blend } of fromBack(strokes)) {
      const inside = size - outsidePart(size, position);
      if (inside === 0) continue;
      const kept = shrink(coverage, inside);
      const band = { ...kept, data: kept.data.map((value) => 255 - value) };
      drawCoverage(ck, canvas, band, area, color, opacity, blendMode(ck, blend));
    }
    withPaint(ck, { blend: ck.BlendMode.DstIn }, (paint) => drawLayer(canvas, paint));
  };

  try {
    return drawPixels(ck, area, (canvas) => {
      drawBehind(canvas);
      const isPlain =
        [gradients, colors].every((list) => list.length === 0) &&
        strokes.every(({ position }) => position === 'outside');
      const over = kind === 'text' ? 'text' : ck.BlendMode.SrcOver;
      const blend = fillOpacity < 1 ? ck.BlendMode.Plus : over;
      if (isPlain)
        withPaint(ck, { alpha: fillOpacity, blend }, (paint) => drawLayer(canvas, paint));
      else isolated(ck, canvas, { blend }, () => drawInside(canvas), box);
    });
  } finally {
    image.delete();
    solid.delete();
  }
}

/** The colors without transparency, so that blend modes have something to work on at the edges. */
function opaque({ width, height, data }: Pixels): Pixels {
  const solid = new Uint8ClampedArray(data);
  for (let at = 3; at < solid.length; at += 4) solid[at] = 255;
  return { width, height, data: solid };
}

function coverageIn(content: Pixels, box: Rect, area: Rect): Coverage {
  const data = new Uint8Array(area.width * area.height);
  for (let y = 0; y < content.height; y += 1)
    for (let x = 0; x < content.width; x += 1)
      data[(y + box.y - area.y) * area.width + x + box.x - area.x] =
        content.data[(y * content.width + x) * 4 + 3]!;
  return { width: area.width, height: area.height, data };
}

/** Runs with a picture of one color whose alpha is the coverage. */
function withCoverage(ck: any, shape: Coverage, color: Rgb, use: (image: any) => void): void {
  const [r, g, b] = color.map((channel) => Math.round(channel * 255)) as Rgb;
  const data = new Uint8ClampedArray(shape.data.length * 4);
  for (let at = 0; at < shape.data.length; at += 1) {
    data[at * 4] = r;
    data[at * 4 + 1] = g;
    data[at * 4 + 2] = b;
    data[at * 4 + 3] = shape.data[at]!;
  }
  const image = toImage(ck, { width: shape.width, height: shape.height, data });
  try {
    use(image);
  } finally {
    image.delete();
  }
}

function drawCoverage(
  ck: any,
  canvas: any,
  shape: Coverage,
  area: Rect,
  color: Rgb,
  alpha: number,
  blend?: any,
): void {
  withCoverage(ck, shape, color, (image) =>
    withPaint(ck, { alpha, blend }, (paint) => drawExact(ck, canvas, image, area.x, area.y, paint)),
  );
}

type Blur = {
  sigma: number;
  /** Pixels that are solid before the blur starts. */
  spread: number;
  color: Rgb;
  opacity: number;
  dx?: number;
  dy?: number;
  /** Multiplies how much is covered, up to full. */
  strength?: number;
};

function drawBlurred(ck: any, canvas: any, coverage: Coverage, area: Rect, blur: Blur): void {
  const { sigma, spread, color, opacity, dx = 0, dy = 0, strength = 1 } = blur;
  withCoverage(ck, grow(coverage, spread), color, (image) =>
    withPaint(ck, { alpha: opacity }, (paint) => {
      const filters: any[] = [];
      const add = (filter: any) => filters.push(filter);
      if (sigma > 0) add(ck.ImageFilter.MakeBlur(sigma, sigma, ck.TileMode.Decal, null));
      let matrix: any;
      if (strength !== 1) {
        matrix = ck.ColorFilter.MakeMatrix([
          ...[1, 0, 0, 0, 0],
          ...[0, 1, 0, 0, 0],
          ...[0, 0, 1, 0, 0],
          ...[0, 0, 0, strength, 0],
        ]);
        add(ck.ImageFilter.MakeColorFilter(matrix, filters.at(-1) ?? null));
      }
      if (filters.length) paint.setImageFilter(filters.at(-1));
      canvas.drawImageOptions(
        image,
        area.x + dx,
        area.y + dy,
        ck.FilterMode.Linear,
        ck.MipmapMode.None,
        paint,
      );
      matrix?.delete();
      for (const filter of filters) filter.delete();
    }),
  );
}

function drawGradient(
  ck: any,
  canvas: any,
  box: Rect,
  gradient: LayerEffects['gradients'][number],
): void {
  const { stops, scale, offset, opacity, blend } = gradient;
  if (stops.length === 0) return;
  const angle = (gradient.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = box.x + box.width * (0.5 + offset.x);
  const y = box.y + box.height * (0.5 + offset.y);
  // The line goes through the middle of the box and ends where it leaves the box.
  const reach = Math.min(box.width / Math.abs(cos || 1e-9), box.height / Math.abs(sin || 1e-9));
  const half = (reach / 2) * scale;
  const shader = ck.Shader.MakeLinearGradient(
    [x - cos * half, y + sin * half],
    [x + cos * half, y - sin * half],
    stops.map(({ color, alpha }) => ck.Color4f(...color, alpha)),
    stops.map(({ at }) => at),
    ck.TileMode.Clamp,
  );
  withPaint(ck, { alpha: opacity, blend: blendMode(ck, blend) }, (paint) => {
    paint.setShader(shader);
    canvas.drawRect(ck.XYWHRect(box.x, box.y, box.width, box.height), paint);
  });
  shader.delete();
}
