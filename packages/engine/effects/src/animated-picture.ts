import { crc32 } from './crc32.js';
import { EFFECT_LIMITS, EffectError } from './effect.js';

export type Size = { width: number; height: number };
/** One picture of an animation, as a change to the one before it. */
export type AnimationFrame = Size & {
  x: number;
  y: number;
  /** In milliseconds. */
  duration: number;
  /** Whether its transparent pixels show what was there before. */
  isBlended: boolean;
  /** What happens to its area before the next frame is drawn. */
  dispose: 'keep' | 'clear' | 'restore';
  /** This frame alone, as a complete file that every browser can read. */
  still(): Uint8Array;
};
export type PictureType = 'image/gif' | 'image/webp' | 'image/png' | 'image/jpeg';
export type AnimatedPicture = Size & { type: PictureType; frames: AnimationFrame[] };

/** Browsers slow such frames down as well, because many old files say that they take no time. */
const TOO_SHORT_MS = 10;
const INSTEAD_MS = 100;
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const damaged = () => new EffectError('The picture is damaged or not complete.');
const lasting = (ms: number) => (ms <= TOO_SHORT_MS ? INSTEAD_MS : ms);
const textAt = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));
const ascii = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function joined(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

/** What a picture really is, whatever its name says. The first 32 bytes are enough. */
export function pictureType(head: Uint8Array): PictureType | undefined {
  if (PNG_START.every((byte, index) => head[index] === byte)) return 'image/png';
  if (/^GIF8[79]a$/.test(textAt(head, 0, 6))) return 'image/gif';
  if (textAt(head, 0, 4) === 'RIFF' && textAt(head, 8, 4) === 'WEBP') return 'image/webp';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  return undefined;
}

/** The size of a PNG, from its first 32 bytes. */
export function pngSize(head: Uint8Array): Size | undefined {
  const isPng = pictureType(head) === 'image/png' && head.length >= 24;
  if (!isPng || textAt(head, 12, 4) !== 'IHDR') return undefined;
  return { width: viewOf(head).getUint32(16), height: viewOf(head).getUint32(20) };
}

/** Whether a picture says at its beginning that it moves. Only a GIF never says it. */
export function isAnimated(head: Uint8Array): boolean {
  const type = pictureType(head);
  if (type === 'image/gif') return true;
  if (type === 'image/webp') return textAt(head, 12, 4) === 'VP8X' && (head[20]! & 2) !== 0;
  if (type !== 'image/png') return false;
  for (let at = 8; at + 8 <= head.length; at += 12 + viewOf(head).getUint32(at)) {
    const name = textAt(head, at + 4, 4);
    if (name === 'acTL' || name === 'IDAT') return name === 'acTL';
  }
  return false;
}

/**
 * Takes an animated GIF, WebP or PNG apart without decoding any pixels. Whoever plays it can
 * decode one frame after the other and never needs all of them at once. A picture that is not
 * animated has a single frame.
 */
export function readAnimatedPicture(bytes: Uint8Array): AnimatedPicture {
  let picture: AnimatedPicture;
  try {
    const type = pictureType(bytes);
    if (type === 'image/gif') picture = readGif(bytes);
    else if (type === 'image/webp') picture = readWebp(bytes);
    else if (type === 'image/png') picture = readPng(bytes);
    else throw new EffectError('This is not a WebP, GIF or PNG picture.');
  } catch (error) {
    // Reading behind the end of the file.
    if (error instanceof RangeError) throw damaged();
    throw error;
  }
  checkSize(picture);
  const { frames, width, height } = picture;
  if (frames.length > EFFECT_LIMITS.frames)
    throw new EffectError(`An animation can have up to ${EFFECT_LIMITS.frames} frames.`);
  const isInside = (frame: AnimationFrame) =>
    frame.width > 0 &&
    frame.height > 0 &&
    frame.x + frame.width <= width &&
    frame.y + frame.height <= height;
  if (!frames.every(isInside)) throw damaged();
  return picture;
}

export function checkSize({ width, height }: Size): void {
  const { side, pixels } = EFFECT_LIMITS;
  if (width < 1 || height < 1) throw damaged();
  if (width > side || height > side || width * height > pixels)
    throw new EffectError(
      `The picture is ${width} × ${height} pixels, which is too large to be played here.`,
    );
}

const single = (type: PictureType, size: Size, bytes: Uint8Array): AnimatedPicture => ({
  ...{ type, ...size },
  frames: [
    {
      ...{ x: 0, y: 0, ...size, duration: INSTEAD_MS, isBlended: false, dispose: 'keep' },
      still: () => bytes,
    },
  ],
});

// ---- GIF

const EXTENSION = 0x21;
const IMAGE = 0x2c;
const CONTROL = 0xf9;
const TRAILER = 0x3b;
/** The number of bytes in the table of colors that these flags announce. */
const tableSize = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

function readGif(bytes: Uint8Array): AnimatedPicture {
  const view = viewOf(bytes);
  const size = { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  const colors = bytes.subarray(13, 13 + tableSize(view.getUint8(10)));
  const skipBlocks = (from: number) => {
    let at = from;
    for (let length = view.getUint8(at); length > 0; length = view.getUint8(at)) at += length + 1;
    return at + 1;
  };
  const frames: AnimationFrame[] = [];
  let control: Uint8Array | undefined;
  for (let at = 13 + colors.length; view.getUint8(at) !== TRAILER; ) {
    const kind = view.getUint8(at);
    if (kind === EXTENSION) {
      const end = skipBlocks(at + 2);
      if (view.getUint8(at + 1) === CONTROL) control = bytes.subarray(at, end);
      at = end;
      continue;
    }
    if (kind !== IMAGE) throw damaged();
    const end = skipBlocks(at + 10 + tableSize(view.getUint8(at + 9)) + 1);
    frames.push(gifFrame(bytes.subarray(0, 13), colors, control, bytes.subarray(at, end)));
    control = undefined;
    at = end;
  }
  if (frames.length === 0) throw damaged();
  return { type: 'image/gif', ...size, frames };
}

function gifFrame(
  header: Uint8Array,
  colors: Uint8Array,
  control: Uint8Array | undefined,
  image: Uint8Array,
): AnimationFrame {
  const read = (at: number) => viewOf(image).getUint16(at, true);
  const [x, y, width, height] = [read(1), read(3), read(5), read(7)];
  const dispose = control ? (control[3]! >> 2) & 7 : 0;
  return {
    ...{ x, y, width, height },
    duration: lasting(control ? viewOf(control).getUint16(4, true) * 10 : 0),
    isBlended: true,
    dispose: dispose === 2 ? 'clear' : dispose === 3 ? 'restore' : 'keep',
    still: () => {
      const start = header.slice();
      start.set(ascii('GIF89a'));
      viewOf(start).setUint16(6, width, true);
      viewOf(start).setUint16(8, height, true);
      const look = control?.slice() ?? new Uint8Array();
      // Only which color is transparent still matters.
      if (control) look.set([control[3]! & 1, 0, 0], 3);
      const alone = image.slice();
      alone.fill(0, 1, 5);
      return joined(start, colors, look, alone, Uint8Array.of(TRAILER));
    },
  };
}

// ---- WebP

type Part = { name: string; content: Uint8Array };

/** The parts of a WebP file, or of one of its frames. */
function* webpParts(bytes: Uint8Array, from: number): Generator<Part> {
  const view = viewOf(bytes);
  for (let at = from; at + 8 <= bytes.length; ) {
    const end = at + 8 + view.getUint32(at + 4, true);
    if (end > bytes.length) throw damaged();
    yield { name: textAt(bytes, at, 4), content: bytes.subarray(at + 8, end) };
    at = end + (end % 2);
  }
}

function webpPart(name: string, content: Uint8Array): Uint8Array {
  const head = new Uint8Array(8);
  head.set(ascii(name));
  viewOf(head).setUint32(4, content.length, true);
  return joined(head, content, new Uint8Array(content.length % 2));
}

const read24 = (bytes: Uint8Array, at: number) =>
  viewOf(bytes).getUint16(at, true) + viewOf(bytes).getUint8(at + 2) * 65536;
/** Sizes are stored one smaller than they are. */
const sizeAt = (bytes: Uint8Array, at: number): Size => ({
  width: read24(bytes, at) + 1,
  height: read24(bytes, at + 3) + 1,
});

function readWebp(bytes: Uint8Array): AnimatedPicture {
  let size: Size | undefined;
  const frames: AnimationFrame[] = [];
  for (const { name, content } of webpParts(bytes, 12)) {
    if (name === 'VP8X') size = sizeAt(content, 4);
    if (name === 'ANMF') frames.push(webpFrame(content));
  }
  if (frames.length === 0) return single('image/webp', size ?? { width: 1, height: 1 }, bytes);
  if (!size) throw damaged();
  return { type: 'image/webp', ...size, frames };
}

function webpFrame(content: Uint8Array): AnimationFrame {
  const size = sizeAt(content, 6);
  const flags = viewOf(content).getUint8(15);
  const parts = [...webpParts(content, 16)];
  const picture = parts.find(({ name }) => name === 'VP8 ' || name === 'VP8L');
  if (!picture) throw damaged();
  const alpha = parts.find(({ name }) => name === 'ALPH');
  return {
    ...{ x: read24(content, 0) * 2, y: read24(content, 3) * 2, ...size },
    duration: lasting(read24(content, 12)),
    isBlended: (flags & 2) === 0,
    dispose: flags & 1 ? 'clear' : 'keep',
    still: () => {
      const pixels = webpPart(picture.name, picture.content);
      if (!alpha) return webpPart('RIFF', joined(ascii('WEBP'), pixels));
      const head = new Uint8Array(10);
      // Says that there is transparency.
      head[0] = 0x10;
      head.set(content.subarray(6, 12), 4);
      const transparency = webpPart('ALPH', alpha.content);
      return webpPart('RIFF', joined(ascii('WEBP'), webpPart('VP8X', head), transparency, pixels));
    },
  };
}

// ---- Animated PNG

function pngPart(name: string, content: Uint8Array): Uint8Array {
  const part = new Uint8Array(content.length + 12);
  part.set(ascii(name), 4);
  part.set(content, 8);
  viewOf(part).setUint32(0, content.length);
  viewOf(part).setUint32(content.length + 8, crc32(part.subarray(4, content.length + 8)));
  return part;
}

function readPng(bytes: Uint8Array): AnimatedPicture {
  const view = viewOf(bytes);
  const size = pngSize(bytes);
  if (!size) throw damaged();
  const header = bytes.subarray(16, 29);
  /** Colors and such, which every frame needs. */
  const shared: Uint8Array[] = [];
  const frames: { frame: AnimationFrame; data: Uint8Array[] }[] = [];
  let isAnimated = false;
  let hasPixels = false;
  for (let at = 33; textAt(bytes, at + 4, 4) !== 'IEND'; ) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) throw damaged();
    const name = textAt(bytes, at + 4, 4);
    const content = bytes.subarray(at + 8, end - 4);
    if (name === 'acTL') isAnimated = true;
    else if (name === 'fcTL') {
      const data: Uint8Array[] = [];
      frames.push({ frame: pngFrame(header, shared, content, data), data });
    } else if (name === 'IDAT') {
      hasPixels = true;
      // Without a frame before it, this picture is only for programs that show no animations.
      frames.at(-1)?.data.push(content);
    } else if (name === 'fdAT') frames.at(-1)?.data.push(content.subarray(4));
    else if (!hasPixels) shared.push(bytes.subarray(at, end));
    at = end;
  }
  if (!isAnimated || frames.length === 0) return single('image/png', size, bytes);
  if (frames.some(({ data }) => data.length === 0)) throw damaged();
  return { type: 'image/png', ...size, frames: frames.map(({ frame }) => frame) };
}

function pngFrame(
  header: Uint8Array,
  shared: readonly Uint8Array[],
  control: Uint8Array,
  data: readonly Uint8Array[],
): AnimationFrame {
  const view = viewOf(control);
  const [width, height] = [view.getUint32(4), view.getUint32(8)];
  const dispose = view.getUint8(24);
  return {
    ...{ x: view.getUint32(12), y: view.getUint32(16), width, height },
    duration: lasting((view.getUint16(20) * 1000) / (view.getUint16(22) || 100)),
    isBlended: view.getUint8(25) === 1,
    dispose: dispose === 1 ? 'clear' : dispose === 2 ? 'restore' : 'keep',
    still: () => {
      const head = header.slice();
      viewOf(head).setUint32(0, width);
      viewOf(head).setUint32(4, height);
      return joined(
        ...[Uint8Array.from(PNG_START), pngPart('IHDR', head), ...shared],
        ...data.map((part) => pngPart('IDAT', part)),
        pngPart('IEND', new Uint8Array()),
      );
    },
  };
}
