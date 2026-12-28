import { deflateSync } from 'node:zlib';
import { crc32 } from './crc32.js';

/** Files for tests. All of them are drawn here, so none of them belongs to anybody. */

type Rgba = readonly [number, number, number, number];
/** A box in one color. */
export type MadeFrame = {
  x?: number;
  y?: number;
  width: number;
  height: number;
  color: Rgba;
  duration?: number;
  isBlended?: boolean;
  dispose?: 'keep' | 'clear' | 'restore';
};
export type MadeAnimation = { width: number; height: number; frames: readonly MadeFrame[] };

const ascii = (text: string) => Buffer.from(text, 'latin1');
const u16 = (value: number) => Buffer.of(value & 255, (value >> 8) & 255);
const u24 = (value: number) => Buffer.of(value & 255, (value >> 8) & 255, (value >> 16) & 255);
const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};

// ---- PNG

function pngPart(name: string, content: Uint8Array): Buffer {
  const body = Buffer.concat([ascii(name), content]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(content.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}

const PNG_START = Buffer.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

function pngHeader(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  return pngPart('IHDR', header);
}

function pngPixels(width: number, height: number, paint: (x: number, y: number) => Rgba): Buffer {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) rows.set(paint(x, y), y * (width * 4 + 1) + 1 + x * 4);
  return deflateSync(rows);
}

export function makePng(
  width: number,
  height: number,
  paint: (x: number, y: number) => Rgba,
): Buffer {
  return Buffer.concat([
    ...[PNG_START, pngHeader(width, height)],
    ...[pngPart('IDAT', pngPixels(width, height, paint)), pngPart('IEND', Buffer.alloc(0))],
  ]);
}

/** `hasPoster` puts a picture in front that is not part of the animation. */
export function makeApng(
  { width, height, frames }: MadeAnimation,
  { hasPoster = false } = {},
): Buffer {
  const count = Buffer.alloc(8);
  count.writeUInt32BE(frames.length);
  const parts = [PNG_START, pngHeader(width, height), pngPart('acTL', count)];
  if (hasPoster)
    parts.push(
      pngPart(
        'IDAT',
        pngPixels(width, height, () => [9, 9, 9, 255]),
      ),
    );
  let order = 0;
  const numbered = (content: Buffer) => {
    const number = Buffer.alloc(4);
    number.writeUInt32BE(order);
    order += 1;
    return Buffer.concat([number, content]);
  };
  frames.forEach((frame, index) => {
    const { x = 0, y = 0, duration = 100, dispose = 'keep', isBlended = true } = frame;
    const control = Buffer.alloc(22);
    [frame.width, frame.height, x, y].forEach((value, at) => control.writeUInt32BE(value, at * 4));
    control.writeUInt16BE(duration, 16);
    control.writeUInt16BE(1000, 18);
    control.set([['keep', 'clear', 'restore'].indexOf(dispose), isBlended ? 1 : 0], 20);
    parts.push(pngPart('fcTL', numbered(control)));
    const pixels = pngPixels(frame.width, frame.height, () => frame.color);
    const isFirst = index === 0 && !hasPoster;
    parts.push(isFirst ? pngPart('IDAT', pixels) : pngPart('fdAT', numbered(pixels)));
  });
  return Buffer.concat([...parts, pngPart('IEND', Buffer.alloc(0))]);
}

// ---- GIF

/** A color is either solid or not there at all. */
export function makeGif({ width, height, frames }: MadeAnimation): Buffer {
  const parts = [ascii('GIF89a'), u16(width), u16(height), Buffer.of(0, 0, 0)];
  for (const frame of frames) {
    const { x = 0, y = 0, duration = 100, dispose = 'keep', color } = frame;
    const after = { keep: 1, clear: 2, restore: 3 }[dispose];
    parts.push(Buffer.of(0x21, 0xf9, 4, (after << 2) | 1), u16(duration / 10), Buffer.of(0, 0));
    parts.push(Buffer.of(0x2c), u16(x), u16(y), u16(frame.width), u16(frame.height));
    const colors = Buffer.alloc(128 * 3);
    colors.set(color.slice(0, 3), 3);
    parts.push(Buffer.of(0x80 | 6), colors, Buffer.of(7));
    // With 128 colors every code is one byte, as long as the table is emptied often enough.
    const codes: number[] = [];
    for (let pixel = 0; pixel < frame.width * frame.height; pixel += 1) {
      if (pixel % 100 === 0) codes.push(128);
      codes.push(color[3] > 0 ? 1 : 0);
    }
    codes.push(129);
    for (let at = 0; at < codes.length; at += 255) {
      const block = codes.slice(at, at + 255);
      parts.push(Buffer.of(block.length, ...block));
    }
    parts.push(Buffer.of(0));
  }
  return Buffer.concat([...parts, Buffer.of(0x3b)]);
}

// ---- WebP

function webpPart(name: string, content: Uint8Array): Buffer {
  const padding = Buffer.alloc(content.length % 2);
  return Buffer.concat([ascii(name), u32(content.length), content, padding]);
}

/** A picture in one color takes no space, because there is only one thing a pixel can be. */
function plainWebp({ width, height, color: [red, green, blue, alpha] }: MadeFrame): Buffer {
  const bits: number[] = [];
  const write = (value: number, count: number) => {
    for (let bit = 0; bit < count; bit += 1) bits.push((value >> bit) & 1);
  };
  write(0x2f, 8);
  write(width - 1, 14);
  write(height - 1, 14);
  write(1, 1);
  // The version, then no transformation, no cache of colors and one table for everything.
  write(0, 6);
  for (const value of [green, red, blue, alpha]) {
    // One symbol of 8 bits.
    write(0b101, 3);
    write(value, 8);
  }
  write(0b0001, 4);
  const bytes = Buffer.alloc(Math.ceil(bits.length / 8));
  bits.forEach((bit, index) => (bytes[index >> 3]! |= bit << (index & 7)));
  return webpPart('VP8L', bytes);
}

/** Places have to be even. */
export function makeWebp({ width, height, frames }: MadeAnimation): Buffer {
  const parts = [
    ascii('WEBP'),
    webpPart('VP8X', Buffer.concat([Buffer.of(0x12, 0, 0, 0), u24(width - 1), u24(height - 1)])),
    webpPart('ANIM', Buffer.alloc(6)),
  ];
  for (const frame of frames) {
    const { x = 0, y = 0, duration = 100, dispose = 'keep', isBlended = true } = frame;
    const flags = (isBlended ? 0 : 2) | (dispose === 'clear' ? 1 : 0);
    const head = [x / 2, y / 2, frame.width - 1, frame.height - 1, duration].map(u24);
    parts.push(webpPart('ANMF', Buffer.concat([...head, Buffer.of(flags), plainWebp(frame)])));
  }
  return webpPart('RIFF', Buffer.concat(parts));
}

/** Makes one animation of pictures that some other program has written as single WebP files. */
export function joinWebp(
  { width, height }: { width: number; height: number },
  pictures: readonly Uint8Array[],
  duration: number,
): Buffer {
  const frames = pictures.map((picture) => {
    const bytes = Buffer.from(picture);
    const parts: Buffer[] = [];
    for (let at = 12; at < bytes.length; ) {
      const end = at + 8 + bytes.readUInt32LE(at + 4);
      if (/^(ALPH|VP8 |VP8L)$/.test(bytes.toString('latin1', at, at + 4)))
        parts.push(bytes.subarray(at, end + (end % 2)));
      at = end + (end % 2);
    }
    const head = [0, 0, width - 1, height - 1, duration].map(u24);
    // Every picture takes the place of the one before.
    return webpPart('ANMF', Buffer.concat([...head, Buffer.of(2), ...parts]));
  });
  const size = Buffer.concat([Buffer.of(0x12, 0, 0, 0), u24(width - 1), u24(height - 1)]);
  const start = [ascii('WEBP'), webpPart('VP8X', size), webpPart('ANIM', Buffer.alloc(6))];
  return webpPart('RIFF', Buffer.concat([...start, ...frames]));
}

// ---- Spine

export type MadeSpine = {
  version?: string;
  isBinary?: boolean;
  /** More of them make an atlas with several pictures. */
  pages?: number;
  isPremultiplied?: boolean;
};
export type MadeFile = { name: string; content: Buffer };

const PAGE = 64;
const CORNER = 24;
/**
 * Orange, then blue. The top left corner is white, which shows whether the picture is the right
 * way round. The half transparent edge shows whether the colors are read the right way.
 */
const pagePaint =
  (page: number, isPremultiplied: boolean) =>
  (x: number, y: number): Rgba => {
    const isEdge = x < 4 || y < 4 || x >= PAGE - 4 || y >= PAGE - 4;
    const alpha = isEdge ? 128 : 255;
    const color = x < CORNER && y < CORNER ? [255, 255, 255] : PAGE_COLORS[page % 2]!;
    const [red, green, blue] = color.map((value) =>
      Math.round(isPremultiplied ? (value * alpha) / 255 : value),
    );
    return [red!, green!, blue!, alpha];
  };
const PAGE_COLORS = [
  [240, 120, 0],
  [0, 120, 240],
];
const SKINS = [
  { name: 'default', side: PAGE },
  { name: 'small', side: PAGE / 2 },
];
const pageName = (index: number) => `sample${index === 0 ? '' : index + 1}.png`;

/**
 * A skeleton with one square for every picture of its atlas, side by side. In `spin` they turn
 * around within a second, in `slide` they move 100 to the right. The skin `small` has them at half
 * the size.
 */
export function makeSpine({
  version = '4.2.40',
  isBinary = false,
  pages = 1,
  isPremultiplied = false,
}: MadeSpine = {}): { skeleton: MadeFile; atlas: MadeFile; pages: MadeFile[] } {
  const isNew = !version.startsWith('3.');
  const skeleton = isBinary
    ? { name: 'sample.skel', content: binarySkeleton(version, isNew, pages) }
    : { name: 'sample.json', content: Buffer.from(jsonSkeleton(version, isNew, pages)) };
  const all = Array.from({ length: pages }, (_, index) => index);
  const atlas = all.map((index) => atlasPage(index, isNew, isPremultiplied)).join('\n\n');
  return {
    skeleton,
    atlas: { name: 'sample.atlas', content: Buffer.from(`${atlas}\n`) },
    pages: all.map((index) => ({
      name: pageName(index),
      content: makePng(PAGE, PAGE, pagePaint(index, isPremultiplied)),
    })),
  };
}

function atlasPage(index: number, isNew: boolean, isPremultiplied: boolean): string {
  const lines = isNew
    ? [
        ...[`size:${PAGE},${PAGE}`, 'filter:Linear,Linear'],
        ...(isPremultiplied ? ['pma:true'] : []),
        ...[`square${index}`, `bounds:0,0,${PAGE},${PAGE}`],
      ]
    : [
        ...[`size: ${PAGE},${PAGE}`, 'format: RGBA8888', 'filter: Linear,Linear'],
        ...['repeat: none', `square${index}`, '  rotate: false', '  xy: 0, 0'],
        ...[`  size: ${PAGE}, ${PAGE}`, `  orig: ${PAGE}, ${PAGE}`, '  offset: 0, 0'],
        '  index: -1',
      ];
  return [pageName(index), ...lines].join('\n');
}

function jsonSkeleton(version: string, isNew: boolean, pages: number): string {
  const all = Array.from({ length: pages }, (_, index) => index);
  const turned = (part: number) => ({
    ...{ time: part / 3, [isNew ? 'value' : 'angle']: part * 120 },
  });
  return JSON.stringify({
    skeleton: {
      ...{ hash: 'made-here', spine: version },
      ...{ x: -PAGE / 2, y: -PAGE / 2, width: PAGE * pages, height: PAGE },
    },
    bones: [{ name: 'root' }, { name: 'body', parent: 'root' }],
    slots: all.map((index) => ({
      ...{ name: `slot${index}`, bone: 'body', attachment: `square${index}` },
    })),
    skins: SKINS.map(({ name, side }) => ({
      name,
      attachments: Object.fromEntries(
        all.map((index) => [
          `slot${index}`,
          { [`square${index}`]: { x: index * PAGE, width: side, height: side } },
        ]),
      ),
    })),
    animations: {
      spin: { bones: { body: { rotate: [0, 1, 2, 3].map(turned) } } },
      slide: { bones: { body: { translate: [{}, { time: 1, x: 100 }] } } },
    },
  });
}

/** Writes numbers and texts in the way that Spine does. */
class SpineWriter {
  private readonly parts: Buffer[] = [];

  /** Small numbers take a single byte. */
  count(...values: number[]): this {
    for (const value of values) {
      const bytes: number[] = [];
      let left = value;
      while (left > 127) {
        bytes.push((left & 127) | 128);
        left >>>= 7;
      }
      this.parts.push(Buffer.of(...bytes, left));
    }
    return this;
  }

  text(value: string): this {
    const bytes = Buffer.from(value);
    this.count(bytes.length + 1);
    this.parts.push(bytes);
    return this;
  }

  floats(...values: number[]): this {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => bytes.writeFloatBE(value, index * 4));
    this.parts.push(bytes);
    return this;
  }

  /** White, or no color at all. */
  white(): this {
    this.parts.push(Buffer.alloc(4, 255));
    return this;
  }

  bytes(): Buffer {
    return Buffer.concat(this.parts);
  }
}

/** The same skeleton as the one above. */
function binarySkeleton(version: string, isNew: boolean, pages: number): Buffer {
  const all = Array.from({ length: pages }, (_, index) => index);
  const to = new SpineWriter();
  if (isNew) to.floats(1, 2);
  else to.text('made-here');
  to.text(version).floats(-PAGE / 2, -PAGE / 2, PAGE * pages, PAGE);
  // The new version knows for which size of things its physics were made.
  if (isNew) to.floats(100);
  to.count(0);
  const texts = [...all.map((index) => `square${index}`), ...SKINS.map(({ name }) => name)];
  to.count(texts.length);
  texts.forEach((text) => to.text(text));
  const named = (text: string) => texts.indexOf(text) + 1;

  to.count(2);
  for (const [index, name] of ['root', 'body'].entries()) {
    to.text(name);
    if (index > 0) to.count(0);
    to.floats(0, 0, 0, 1, 1, 0, 0, 0).count(0, 0);
  }
  to.count(pages);
  for (const index of all)
    to.text(`slot${index}`)
      .count(1)
      .white()
      .white()
      .count(named(`square${index}`), 0);
  // No constraints.
  to.count(...(isNew ? [0, 0, 0, 0] : [0, 0, 0]));

  for (const { name, side } of SKINS) {
    if (name !== 'default') {
      // How many skins there are besides the first one.
      to.count(1);
      if (isNew) to.text(name).count(0, 0, 0, 0, 0);
      else to.count(named(name), 0, 0, 0, 0);
    }
    to.count(pages);
    for (const index of all) {
      to.count(index, 1, named(`square${index}`));
      if (isNew) to.count(0).floats(index * PAGE, 0, 1, 1, side, side);
      else
        to.count(0, 0, 0)
          .floats(0, index * PAGE, 0, 1, 1, side, side)
          .white();
    }
  }
  // No events, and two animations.
  to.count(0, 2);
  const animation = (name: string, kind: number, frames: number[][]) => {
    to.text(name);
    if (isNew) to.count(1);
    // Nothing for slots, then one timeline for the second bone.
    to.count(0, 1, 1, 1, kind, frames.length);
    if (isNew) to.count(0);
    frames.forEach((frame, index) => {
      to.floats(...frame);
      // Between two frames it moves evenly. The versions write that on different sides.
      if (isNew ? index > 0 : index < frames.length - 1) to.count(0);
    });
    to.count(...(isNew ? [0, 0, 0, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0]));
  };
  const turns = [0, 1, 2, 3].map((part) => [part / 3, part * 120]);
  animation('spin', 0, turns);
  animation('slide', 1, [
    [0, 0, 0],
    [1, 100, 0],
  ]);
  return to.bytes();
}
