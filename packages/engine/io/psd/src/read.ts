import {
  getCompositeImageData,
  getLayerImageData,
  getLayerMaskImageData,
  initializeCanvas,
  readPsd,
  type Color,
  type Layer,
  type LayerEffectsInfo,
  type PixelData,
  type Psd,
} from 'ag-psd';
import { mergeStops, type LayerEffects, type Rgb } from './effects.js';
import {
  checkHeader,
  checkPicture,
  DEFAULT_LIMITS,
  PsdError,
  readHeader,
  type PsdLimits,
} from './limits.js';
import { plainText, type PsdNodeKind, type PsdTexts, type PsdWarning, type Rect } from './manifest.js';
import type { Pixels } from './pixels.js';

export * from './effects.js';
export * from './limits.js';

export type SourceMask = {
  box: Rect;
  /** How much of the layer shows beyond the box, from 0 to 255. */
  outside: number;
  /** 1 for the mask as painted, 0 for no mask at all. */
  density: number;
  /** One byte for each pixel of the box, decoded when it is asked for. */
  read: () => Uint8Array | undefined;
};

export type SourceLayer = {
  id: number;
  photoshopId?: number;
  name: string;
  kind: PsdNodeKind;
  /** What a text layer says, whatever its shape and direction. */
  text?: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  fillOpacity: number;
  blend: string;
  clipped: boolean;
  box: Rect;
  mask?: SourceMask;
  effects?: LayerEffects;
  warnings: PsdWarning[];
  /** Decodes the pixels without mask and effects. Keep only one layer in memory at a time. */
  read: () => Pixels | undefined;
  /** From back to front. */
  children?: SourceLayer[];
};

export type PsdSource = {
  width: number;
  height: number;
  layerCount: number;
  groupCount: number;
  warnings: PsdWarning[];
  layers: SourceLayer[];
  /** The picture Photoshop stored, or undefined when the file only has a placeholder for it. */
  readComposite: () => Pixels | undefined;
  /** The small JPEG for file browsers. */
  thumbnail?: Uint8Array;
};

/** The blend modes that can be drawn. All others fall back to Normal, with a warning. */
export const SUPPORTED_BLENDS: ReadonlySet<string> = new Set([
  ...['pass through', 'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten'],
  ...['color dodge', 'color burn', 'hard light', 'soft light', 'difference', 'exclusion'],
  ...['hue', 'saturation', 'color', 'luminosity', 'linear dodge'],
]);

initializeCanvas(
  () => {
    throw new Error('Pictures are read as bytes, not as a canvas');
  },
  (width, height) =>
    ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as unknown as ImageData,
);

/** Reads the structure of a file. Pictures stay packed until a layer is asked for them. */
export function openPsd(bytes: Uint8Array, limits: PsdLimits = DEFAULT_LIMITS): PsdSource {
  const header = readHeader(bytes);
  checkHeader(header, bytes.byteLength, limits);
  let psd: Psd;
  try {
    psd = readPsd(bytes, {
      useRawData: true,
      useRawThumbnail: true,
      skipLinkedFilesData: true,
      totalMemoryLimit: limits.memory,
    });
  } catch (error) {
    throw new PsdError(`The file is damaged or incomplete (${reasonOf(error)})`);
  }
  const { width, height } = psd;
  const canvas: Rect = { x: 0, y: 0, width, height };
  const counts = { layers: 0, groups: 0, next: 0 };
  const globalAngle = psd.imageResources?.globalAngle ?? 120;

  const convert = (layer: Layer): SourceLayer => {
    const id = counts.next;
    counts.next += 1;
    if (counts.next > limits.layers)
      throw new PsdError(`The document has more than ${limits.layers} layers`);
    const name = layer.name ?? '';
    const box = boxOf(layer);
    const isGroup = layer.children !== undefined;
    counts[isGroup ? 'groups' : 'layers'] += 1;
    if (!isGroup) checkPicture(`Layer “${name}”`, box.width, box.height, bytes.byteLength, limits);
    const warnings = new Set<PsdWarning>();
    const mask = readMask(layer, bytes.byteLength, limits, warnings);
    const effects = isGroup ? undefined : readEffects(layer.effects, globalAngle, warnings);
    if (effects) effects.isMaskedAfterwards = layer.layerMaskAsGlobalMask ?? false;
    if (isGroup && hasEffects(layer.effects)) warnings.add('group-effects');
    addLayerWarnings(layer, warnings);
    const kind = kindOf(layer);
    const solid =
      kind === 'fill' && layer.vectorFill?.type === 'color' ? layer.vectorFill : undefined;
    const isEmpty = box.width === 0 || box.height === 0;
    if (kind === 'fill' && !solid && isEmpty) warnings.add('fill');
    return {
      id,
      ...(layer.id !== undefined && { photoshopId: layer.id }),
      name,
      kind,
      ...(kind === 'text' && { text: plainText(layer.text?.text ?? '') }),
      visible: !layer.hidden,
      locked: Boolean(layer.protected?.position || layer.protected?.all),
      opacity: layer.opacity ?? 1,
      fillOpacity: layer.fillOpacity ?? 1,
      blend: layer.blendMode ?? 'normal',
      clipped: layer.clipping ?? false,
      box: solid && isEmpty ? canvas : box,
      mask,
      effects,
      warnings: [...warnings],
      read: () => {
        if (isGroup || layer.adjustment) return undefined;
        if (solid && isEmpty) return plain(width, height, toRgb(solid.color));
        return decode(() => getLayerImageData(layer), `Layer “${name}”`);
      },
      children: layer.children?.map(convert),
    };
  };

  const readStored = () => decode(() => getCompositeImageData(psd), 'The stored picture');
  // Files that never had layers only consist of the stored picture.
  const isFlat = !psd.children?.length;
  const layers = isFlat ? [background(canvas, readStored)] : psd.children!.map(convert);
  const hasComposite = isFlat || psd.imageResources?.versionInfo?.hasRealMergedData === true;
  const warnings: PsdWarning[] = [];
  if (header.colorMode !== 'RGB') warnings.push('color-mode');
  else if (hasForeignProfile(psd.imageResources?.iccProfile)) warnings.push('color-profile');
  if (header.bits > 8) warnings.push('bit-depth');
  return {
    width,
    height,
    layerCount: isFlat ? 1 : counts.layers,
    groupCount: counts.groups,
    warnings,
    layers,
    readComposite: () => (hasComposite ? readStored() : undefined),
    thumbnail: psd.imageResources?.thumbnailRaw?.data,
  };
}

/** The words of all text layers, by the numbers that the layers have in the manifest. */
export function textsOf(layers: readonly SourceLayer[]): PsdTexts {
  const texts: PsdTexts = {};
  const visit = ({ id, text, children }: SourceLayer) => {
    if (text !== undefined) texts[id] = text;
    children?.forEach(visit);
  };
  layers.forEach(visit);
  return texts;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function boxOf({ left = 0, top = 0, right = 0, bottom = 0 }: Partial<Layer>): Rect {
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function kindOf(layer: Layer): PsdNodeKind {
  if (layer.children) return 'group';
  if (layer.adjustment) return 'adjustment';
  if (layer.text) return 'text';
  if (layer.placedLayer) return 'smart';
  if (layer.vectorFill) return layer.vectorMask ? 'shape' : 'fill';
  return 'pixel';
}

function background(box: Rect, read: () => Pixels | undefined): SourceLayer {
  return {
    id: 0,
    name: 'Background',
    kind: 'pixel',
    visible: true,
    locked: true,
    opacity: 1,
    fillOpacity: 1,
    blend: 'normal',
    clipped: false,
    box,
    warnings: [],
    read,
  };
}

function plain(width: number, height: number, color: Rgb): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  const [r, g, b] = color.map((channel) => Math.round(channel * 255)) as Rgb;
  for (let at = 0; at < data.length; at += 4) {
    data[at] = r;
    data[at + 1] = g;
    data[at + 2] = b;
    data[at + 3] = 255;
  }
  return { width, height, data };
}

function decode(read: () => PixelData | undefined, what: string): Pixels | undefined {
  let picture: PixelData | undefined;
  try {
    picture = read();
  } catch (error) {
    throw new PsdError(`${what} cannot be read (${reasonOf(error)})`);
  }
  if (!picture || !picture.width || !picture.height) return undefined;
  const { width, height, data } = picture;
  if (!(data instanceof Uint16Array)) return { width, height, data: data as Uint8ClampedArray };
  const reduced = new Uint8ClampedArray(data.length);
  for (let at = 0; at < data.length; at += 1) reduced[at] = Math.round(data[at]! / 257);
  return { width, height, data: reduced };
}

function readMask(
  layer: Layer,
  fileBytes: number,
  limits: PsdLimits,
  warnings: Set<PsdWarning>,
): SourceMask | undefined {
  const { mask } = layer;
  if (!mask || mask.disabled) return undefined;
  const box = boxOf(mask);
  checkPicture(`The mask of “${layer.name}”`, box.width, box.height, fileBytes, limits);
  const outside = mask.defaultColor ?? 0;
  // Photoshop keeps an entry for masks that were deleted, with no size and nothing hidden.
  if (box.width === 0 && outside === 255) return undefined;
  if (mask.userMaskFeather || mask.vectorMaskFeather) warnings.add('mask-feather');
  return {
    box,
    outside,
    density: (mask.fromVectorData ? mask.vectorMaskDensity : mask.userMaskDensity) ?? 1,
    read: () => {
      const pixels = decode(() => getLayerMaskImageData(layer), `The mask of “${layer.name}”`);
      if (!pixels) return undefined;
      const values = new Uint8Array(pixels.width * pixels.height);
      for (let at = 0; at < values.length; at += 1) values[at] = pixels.data[at * 4]!;
      return values;
    },
  };
}

function addLayerWarnings(layer: Layer, warnings: Set<PsdWarning>): void {
  if (!SUPPORTED_BLENDS.has(layer.blendMode ?? 'normal')) warnings.add('blend-mode');
  if (layer.adjustment) warnings.add('adjustment');
  if (layer.artboard) warnings.add('artboard');
  if (layer.knockout) warnings.add('knockout');
  if (layer.channelBlendingRestrictions?.length) warnings.add('channels');
  if (layer.vectorMask && !layer.vectorMask.disable && !layer.vectorFill && !layer.mask)
    warnings.add('vector-mask');
  const isFull = (range: readonly number[]) =>
    range.length < 4 || (range[0] === 0 && range[1] === 0 && range[2] === 255 && range[3] === 255);
  const ranges = layer.blendingRanges;
  if (
    ranges &&
    ![
      ranges.compositeGrayBlendSource,
      ranges.compositeGraphBlendDestinationRange,
      ...ranges.ranges.flatMap(({ sourceRange, destRange }) => [sourceRange, destRange]),
    ].every(isFull)
  )
    warnings.add('blend-if');
}

type Switchable = { enabled?: boolean };
function active<T extends Switchable>(effects: T | T[] | undefined): T[] {
  if (!effects) return [];
  return (Array.isArray(effects) ? effects : [effects]).filter(({ enabled }) => enabled !== false);
}

function hasEffects(effects: LayerEffectsInfo | undefined): boolean {
  if (!effects || effects.disabled) return false;
  return Object.entries(effects).some(
    ([kind, effect]) =>
      kind !== 'scale' && kind !== 'disabled' && active(effect as Switchable).length > 0,
  );
}

const isPlainContour = (contour?: { name: string }) => !contour || /linear/i.test(contour.name);

function readEffects(
  info: LayerEffectsInfo | undefined,
  globalAngle: number,
  warnings: Set<PsdWarning>,
): LayerEffects | undefined {
  if (!info || !hasEffects(info)) return undefined;
  const pixels = (value?: { value: number }) => (value?.value ?? 0) * (info.scale ?? 1);
  if (active(info.innerShadow).length) warnings.add('inner-shadow');
  if (active(info.innerGlow).length) warnings.add('inner-glow');
  if (active(info.bevel).length) warnings.add('bevel');
  if (active(info.satin).length) warnings.add('satin');
  if (active(info.patternOverlay).length) warnings.add('pattern-overlay');

  const shadows = active(info.dropShadow);
  const [glow] = active(info.outerGlow);
  const strokes = active(info.stroke).filter(({ fillType }) => {
    if (!fillType || fillType === 'color') return true;
    warnings.add('stroke-fill');
    return false;
  });
  const colors = active(info.solidFill);
  const gradients = active(info.gradientOverlay).filter(({ type, gradient }) => {
    if ((!type || type === 'linear') && gradient?.type === 'solid') return true;
    warnings.add('gradient-style');
    return false;
  });
  if ([shadows, strokes, colors, gradients].some((list) => list.length > 1))
    warnings.add('effect-order');
  if (
    shadows.some(({ contour }) => !isPlainContour(contour)) ||
    (glow &&
      (!isPlainContour(glow.contour) ||
        glow.noise ||
        glow.gradient ||
        (glow.technique && glow.technique !== 'softer')))
  )
    warnings.add('effect-detail');
  // Black multiplied and white screened give the same as painting them normally.
  const blendsAlone = (blend: string | undefined, color: Rgb) =>
    !blend ||
    blend === 'normal' ||
    (['multiply', 'linear burn', 'darken'].includes(blend) &&
      color.every((channel) => channel === 0)) ||
    (['screen', 'lighten', 'linear dodge'].includes(blend) &&
      color.every((channel) => channel === 1));
  for (const effect of [...shadows, ...(glow ? [glow] : [])])
    if (!blendsAlone(effect.blendMode, toRgb(effect.color))) warnings.add('effect-blend');
  for (const stroke of strokes)
    if (stroke.position !== 'inside' && !blendsAlone(stroke.blendMode, toRgb(stroke.color)))
      warnings.add('effect-blend');
  for (const { blendMode = 'normal' } of [...strokes, ...colors, ...gradients])
    if (!SUPPORTED_BLENDS.has(blendMode)) warnings.add('blend-mode');

  return {
    isMaskedAfterwards: false,
    shadows: shadows.map((shadow) => {
      const angle = ((shadow.useGlobalLight ? globalAngle : (shadow.angle ?? 120)) * Math.PI) / 180;
      const distance = pixels(shadow.distance);
      return {
        dx: -Math.cos(angle) * distance,
        dy: Math.sin(angle) * distance,
        size: pixels(shadow.size),
        spread: (shadow.choke?.value ?? 0) / 100,
        color: toRgb(shadow.color),
        opacity: shadow.opacity ?? 1,
        isHiddenByLayer: shadow.layerConceals ?? true,
      };
    }),
    glow: glow && {
      size: pixels(glow.size),
      spread: (glow.choke?.value ?? 0) / 100,
      range: glow.range ?? 0.5,
      color: toRgb(glow.color),
      opacity: glow.opacity ?? 1,
    },
    strokes: strokes.map((stroke) => ({
      size: pixels(stroke.size),
      position: stroke.position ?? 'outside',
      color: toRgb(stroke.color),
      opacity: stroke.opacity ?? 1,
      blend: stroke.blendMode ?? 'normal',
    })),
    colors: colors.map(({ color, opacity = 1, blendMode = 'normal' }) => ({
      color: toRgb(color),
      opacity,
      blend: blendMode,
    })),
    gradients: gradients.map((overlay) => {
      const gradient = overlay.gradient as Extract<typeof overlay.gradient, { type: 'solid' }>;
      return {
        stops: mergeStops(
          gradient.colorStops.map((stop) => ({ ...stop, color: toRgb(stop.color) })),
          gradient.opacityStops,
          overlay.reverse ?? false,
          gradient.smoothness ?? 1,
        ),
        angle: overlay.angle ?? 90,
        scale: overlay.scale ?? 1,
        offset: overlay.offset ?? { x: 0, y: 0 },
        opacity: overlay.opacity ?? 1,
        blend: overlay.blendMode ?? 'normal',
      };
    }),
  };
}

function toRgb(color: Color | undefined): Rgb {
  if (!color) return [0, 0, 0];
  if ('r' in color) return [color.r / 255, color.g / 255, color.b / 255];
  if ('fr' in color) return [color.fr, color.fg, color.fb];
  if ('h' in color) {
    const { h, s, b } = color;
    const channel = (offset: number) => {
      const part = (offset + h * 6) % 6;
      return b - b * s * Math.max(0, Math.min(part, 4 - part, 1));
    };
    return [channel(5), channel(3), channel(1)];
  }
  if ('c' in color) {
    const ink = (value: number) => (1 - value / 255) * (1 - color.k / 255);
    return [ink(color.c), ink(color.m), ink(color.y)];
  }
  if ('k' in color) return [1 - color.k / 255, 1 - color.k / 255, 1 - color.k / 255];
  return labToRgb(color.l * 100, color.a * 128, color.b * 128);
}

function labToRgb(l: number, a: number, b: number): Rgb {
  const y = (l + 16) / 116;
  const linear = (value: number) =>
    value ** 3 > 0.008856 ? value ** 3 : (value - 16 / 116) / 7.787;
  const [x, luminance, z] = [0.9505 * linear(y + a / 500), linear(y), 1.089 * linear(y - b / 200)];
  const encode = (value: number) =>
    Math.min(
      1,
      Math.max(0, value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055),
    );
  return [
    encode(3.2406 * x - 1.5372 * luminance - 0.4986 * z),
    encode(-0.9689 * x + 1.8758 * luminance + 0.0415 * z),
    encode(0.0557 * x - 0.204 * luminance + 1.057 * z),
  ];
}

/** Whether the file has a color profile whose own description does not say sRGB. */
function hasForeignProfile(profile: Uint8Array | undefined): boolean {
  if (!profile || profile.length < 132) return false;
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  const tags = Math.min(view.getUint32(128), 100);
  for (let index = 0; index < tags; index += 1) {
    const at = 132 + index * 12;
    if (at + 12 > profile.length) break;
    if (view.getUint32(at) !== 0x64657363) continue;
    const start = view.getUint32(at + 4);
    const text = new TextDecoder('latin1')
      .decode(profile.subarray(start, start + view.getUint32(at + 8)))
      .replaceAll('\0', '');
    return !/sRGB/i.test(text);
  }
  return false;
}
