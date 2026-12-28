import type { Pixels, Rect } from '@design-studio/psd-io';

const SKIA_BLENDS: Record<string, string> = {
  'pass through': 'SrcOver',
  normal: 'SrcOver',
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  darken: 'Darken',
  lighten: 'Lighten',
  'color dodge': 'ColorDodge',
  'color burn': 'ColorBurn',
  'hard light': 'HardLight',
  'soft light': 'SoftLight',
  difference: 'Difference',
  exclusion: 'Exclusion',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
  'linear dodge': 'Plus',
};

/** Whether the colors depend on what lies below, instead of only covering it. */
export const blendsWithBelow = (blend: string): boolean =>
  (SKIA_BLENDS[blend] ?? 'SrcOver') !== 'SrcOver';

export function blendMode(ck: any, blend: string): any {
  return ck.BlendMode[SKIA_BLENDS[blend] ?? 'SrcOver'];
}

/**
 * Photoshop mixes the colors of text with what is below it in a space of its own, "Blend Text
 * Colors Using Gamma 1.45" in its color settings. Without this, the soft edges of small letters
 * come out up to 30 of 255 levels too dark or too light.
 */
const TEXT_BLEND = `
half3 toMixing(half3 color) {
  half3 low = color / 12.92;
  half3 high = pow((color + 0.055) / 1.055, half3(2.4));
  return pow(mix(low, high, step(half3(0.04045), color)), half3(1.0 / 1.45));
}
half3 fromMixing(half3 color) {
  half3 light = pow(color, half3(1.45));
  half3 low = light * 12.92;
  half3 high = 1.055 * pow(light, half3(1.0 / 2.4)) - 0.055;
  return mix(low, high, step(half3(0.0031308), light));
}
half4 main(half4 text, half4 below) {
  half rest = below.a * (1.0 - text.a);
  half alpha = text.a + rest;
  if (text.a <= 0.0 || rest <= 0.0) return text + below * (1.0 - text.a);
  half3 mixed = toMixing(clamp(text.rgb / text.a, 0.0, 1.0)) * text.a
    + toMixing(clamp(below.rgb / below.a, 0.0, 1.0)) * rest;
  return half4(clamp(fromMixing(mixed / alpha), 0.0, 1.0) * alpha, alpha);
}`;

const textBlenders = new WeakMap<object, any>();

/** For `Paint.setBlender`. It is made once and never deleted. */
function textBlender(ck: any): any {
  let blender = textBlenders.get(ck);
  if (!blender) {
    const problems: string[] = [];
    const effect = ck.RuntimeEffect.MakeForBlender(TEXT_BLEND, (text: string) =>
      problems.push(text),
    );
    if (!effect) throw new Error(`The blending of text cannot be set up: ${problems.join(' ')}`);
    blender = effect.makeBlender([]);
    effect.delete();
    textBlenders.set(ck, blender);
  }
  return blender;
}

function describe(ck: any, width: number, height: number) {
  return {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  };
}

/** The caller deletes the image. */
export function toImage(ck: any, { width, height, data }: Pixels): any {
  const image = ck.MakeImage(describe(ck, width, height), data, width * 4);
  if (!image) throw new Error(`No memory for a picture of ${width} × ${height} pixels`);
  return image;
}

/** Copies the pixels of an image out, exactly as they are stored. */
export function readImage(ck: any, image: any): Pixels {
  const [width, height] = [image.width(), image.height()];
  const data = image.readPixels(0, 0, describe(ck, width, height));
  if (!data) throw new Error(`No memory for a picture of ${width} × ${height} pixels`);
  return { width, height, data };
}

/** Draws on an empty canvas whose origin is the corner of `area`, and returns the result. */
export function drawPixels(ck: any, area: Rect, draw: (canvas: any) => void): Pixels {
  const surface = ck.MakeSurface(area.width, area.height);
  if (!surface) throw new Error(`No memory for a picture of ${area.width} × ${area.height} pixels`);
  try {
    const canvas = surface.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    canvas.translate(-area.x, -area.y);
    draw(canvas);
    surface.flush();
    const image = surface.makeImageSnapshot();
    try {
      return readImage(ck, image);
    } finally {
      image.delete();
    }
  } finally {
    surface.delete();
  }
}

/** `blend` is a blend mode of CanvasKit, or `text` for the way Photoshop blends letters. */
export type PaintSettings = { blend?: any; alpha?: number };

/** Runs with a new paint and frees it afterwards. */
export function withPaint(ck: any, settings: PaintSettings, use: (paint: any) => void): void {
  const paint = new ck.Paint();
  if (settings.alpha !== undefined) paint.setAlphaf(settings.alpha);
  if (settings.blend === 'text') paint.setBlender(textBlender(ck));
  else if (settings.blend !== undefined) paint.setBlendMode(settings.blend);
  try {
    use(paint);
  } finally {
    paint.delete();
  }
}

/** Everything drawn in `draw` is put on the canvas as one picture. */
export function isolated(
  ck: any,
  canvas: any,
  settings: PaintSettings,
  draw: () => void,
  bounds?: Rect,
): void {
  withPaint(ck, settings, (paint) =>
    canvas.saveLayer(paint, bounds && ck.XYWHRect(bounds.x, bounds.y, bounds.width, bounds.height)),
  );
  draw();
  canvas.restore();
}

/** Pixel for pixel, for pictures that lie on whole pixels. */
export function drawExact(
  ck: any,
  canvas: any,
  image: any,
  x: number,
  y: number,
  paint?: any,
): void {
  canvas.drawImageOptions(image, x, y, ck.FilterMode.Nearest, ck.MipmapMode.None, paint ?? null);
}
