import { Reader, type Block } from '../byte-reader.js';
import { PsdError } from '../limits.js';
import { isDescriptor, numbersIn, readDescriptor, type Descriptor } from './descriptor.js';
import type { Box, LayerRecord } from './structure.js';

export type Offset = { dx: number; dy: number };
/** Leads from the document to the document: `[a, b, c, d, e, f]`, as in the design file. */
export type Matrix = readonly [number, number, number, number, number, number];

const MASK_BOX = 16;
/** The box, two values, and the same again for the mask as painted when there is a vector mask. */
const MASK_WITH_PAINTED = 36;
/** Bit 0 of the values of a mask: it has its own place and does not follow the layer. */
const UNLINKED = 1;
const HAS_SETTINGS = 16;
/** The same for a vector mask, whose values are in other places. */
const UNLINKED_PATH = 4;
const PATH_START = 8;
const PATH_ENTRY = 26;
/** The entries that are points. Each has three pairs of numbers, down and across. */
const POINT_KINDS = new Set([1, 2, 4, 5]);
const PATH_ONE = 2 ** 24;

/** What says where something is in ways that are not understood here. */
const UNMOVABLE: Record<string, string> = {
  artb: 'Artboards',
  artd: 'Artboards',
  abdd: 'Artboards',
  FXid: 'Smart objects with filters',
  FEid: 'Smart objects with filters',
};

export type MoveOptions = {
  /** Leaves masks where they are that Photoshop would not move along either. */
  keepsUnlinked?: boolean;
};

/** Moves one layer, without those inside it. It stays the kind of layer that it is. */
export function moveRecord(
  record: LayerRecord,
  offset: Offset,
  document: { width: number; height: number },
  { keepsUnlinked = false }: MoveOptions = {},
): void {
  const { dx, dy } = offset;
  if (!Number.isInteger(dx) || !Number.isInteger(dy))
    throw new PsdError('Layers can only be moved by whole pixels');
  refuseUnmovable(record);
  record.box = moveBox(record.box, offset);
  record.mask = moveMask(record.mask, offset, keepsUnlinked);
  record.blocks = record.blocks.map((block) => {
    const content = new Uint8Array(block.content);
    const move = MOVERS[block.key];
    if (!move) return block;
    move(content, offset, document, keepsUnlinked);
    return { ...block, content };
  });
}

export function refuseUnmovable({ blocks }: LayerRecord): void {
  for (const { key } of blocks)
    if (UNMOVABLE[key]) throw new PsdError(`${UNMOVABLE[key]} cannot be moved here`);
}

/** Layers without pixels have a box of zeros wherever they are. */
function moveBox(box: Box, { dx, dy }: Offset): Box {
  const { top, left, bottom, right } = box;
  if (top === bottom && left === right) return box;
  return { top: top + dy, left: left + dx, bottom: bottom + dy, right: right + dx };
}

function moveMask(mask: Uint8Array, offset: Offset, keepsUnlinked: boolean): Uint8Array {
  if (mask.length === 0) return mask;
  const moved = new Uint8Array(mask);
  const view = viewOf(moved);
  const moveAt = (at: number, values: number) => {
    if (keepsUnlinked && values & UNLINKED) return;
    const [top, left, bottom, right] = [0, 4, 8, 12].map((by) => view.getInt32(at + by));
    const box = moveBox({ top: top!, left: left!, bottom: bottom!, right: right! }, offset);
    [box.top, box.left, box.bottom, box.right].forEach((side, index) =>
      view.setInt32(at + index * 4, side),
    );
  };
  moveAt(0, mask[MASK_BOX + 1]!);
  if (mask.length >= MASK_WITH_PAINTED && !hasOnlySettings(mask))
    moveAt(MASK_BOX + 4, mask[MASK_BOX + 2]!);
  return moved;
}

/** Density and feather take up to 19 bytes, which looks like the values of a second mask. */
function hasOnlySettings(mask: Uint8Array): boolean {
  if (!(mask[MASK_BOX + 1]! & HAS_SETTINGS)) return false;
  const settings = mask[MASK_BOX + 2]!;
  const sizes = [1, 8, 1, 8].filter((_, bit) => settings & (1 << bit));
  const end = MASK_BOX + 3 + sizes.reduce((all, size) => all + size, 0);
  return settings > 0 && settings < 16 && mask.length - end >= 0 && mask.length - end < 4;
}

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

type Mover = (
  content: Uint8Array,
  offset: Offset,
  document: { width: number; height: number },
  keepsUnlinked: boolean,
) => void;

const movePath: Mover = (content, { dx, dy }, { width, height }, keepsUnlinked) => {
  const view = viewOf(content);
  if (keepsUnlinked && view.getUint32(4) & UNLINKED_PATH) return;
  for (let at = PATH_START; at + PATH_ENTRY <= content.length; at += PATH_ENTRY) {
    if (!POINT_KINDS.has(view.getUint16(at))) continue;
    for (let point = at + 2; point < at + PATH_ENTRY; point += 8) {
      view.setInt32(point, view.getInt32(point) + Math.round((dy / height) * PATH_ONE));
      view.setInt32(point + 4, view.getInt32(point + 4) + Math.round((dx / width) * PATH_ONE));
    }
  }
};

/** Kinds of live shapes that keep all their places in the names below. */
const LIVE_SHAPES = new Set([1, 2, 5]);
const ACROSS = new Set(['Left', 'Rght', 'Hrzn', 'tx']);
const DOWN = new Set(['Top ', 'Btom', 'Vrtc', 'ty']);

const moveLiveShape: Mover = (content, { dx, dy }) => {
  const reader = new Reader(content);
  reader.skip(4);
  const shape = readDescriptor(reader);
  const list = shape.fields.get('keyDescriptorList')?.value;
  for (const { value } of Array.isArray(list) ? list : []) {
    const kind = isDescriptor(value) && value.fields.get('keyOriginType')?.value;
    if (typeof kind !== 'number' || !LIVE_SHAPES.has(kind))
      throw new PsdError('Live shapes of this kind cannot be moved here');
  }
  for (const { path, field } of numbersIn(shape)) {
    const name = path.at(-1)!;
    const by = ACROSS.has(name) ? dx : DOWN.has(name) ? dy : 0;
    if (by !== 0) setNumber(content, field.end, (field.value as number) + by);
  }
};

function setNumber(content: Uint8Array, end: number, value: number): void {
  viewOf(content).setFloat64(end - 8, value);
}

const translation = ({ dx, dy }: Offset): Matrix => [1, 0, 0, 1, dx, dy];

/** Smart objects are placed by the four corners of their picture. */
function placeCorners(content: Uint8Array, ends: readonly number[], matrix: Matrix): void {
  const view = viewOf(content);
  for (let index = 0; index + 1 < ends.length; index += 2) {
    const [atX, atY] = [ends[index]! - 8, ends[index + 1]! - 8];
    const [x, y] = applied(matrix, view.getFloat64(atX), view.getFloat64(atY));
    view.setFloat64(atX, x);
    view.setFloat64(atY, y);
  }
}

const applied = ([a, b, c, d, e, f]: Matrix, x: number, y: number) =>
  [a * x + c * y + e, b * x + d * y + f] as const;

/** Changes the corners in the block that only older versions of Photoshop read. */
function transformOldPlaced(content: Uint8Array, matrix: Matrix): void {
  const reader = new Reader(content);
  reader.skip(8);
  reader.skip(reader.u8());
  reader.skip(16);
  const ends = Array.from({ length: 8 }, () => {
    reader.f64();
    return reader.at;
  });
  placeCorners(content, ends, matrix);
}

export function readPlaced(content: Uint8Array): Descriptor {
  const reader = new Reader(content);
  if (reader.text(4) !== 'soLD') throw new PsdError('A smart object cannot be read');
  reader.skip(4);
  return readDescriptor(reader);
}

function transformPlaced(content: Uint8Array, matrix: Matrix): void {
  const { fields } = readPlaced(content);
  if (fields.has('filterFX'))
    throw new PsdError('Smart objects with filters cannot be changed here');
  for (const key of ['Trnf', 'nonAffineTransform']) {
    const list = fields.get(key)?.value;
    if (!Array.isArray(list)) continue;
    if (list.length !== 8) throw new PsdError('A smart object cannot be read');
    placeCorners(
      content,
      list.map(({ end }) => end),
      matrix,
    );
  }
}

const TEXT_MATRIX = 2;

/** The matrix leads from the text to the document, so what is done to the document comes after it. */
function transformText(content: Uint8Array, matrix: Matrix): void {
  const view = viewOf(content);
  const at = (index: number) => TEXT_MATRIX + index * 8;
  const [a, b, c, d, e, f] = Array.from({ length: 6 }, (_, index) => view.getFloat64(at(index)));
  const [m, n, o, p] = matrix;
  const place = applied(matrix, e!, f!);
  const now = [m * a! + o * b!, n * a! + p * b!, m * c! + o * d!, n * c! + p * d!, ...place];
  now.forEach((value, index) => view.setFloat64(at(index), value));
}

const TRANSFORMS: Record<string, (content: Uint8Array, matrix: Matrix) => void> = {
  TySh: transformText,
  SoLd: transformPlaced,
  SoLE: transformPlaced,
  PlLd: transformOldPlaced,
};

const MOVERS: Record<string, Mover> = {
  vmsk: movePath,
  vsms: movePath,
  vogk: moveLiveShape,
  ...Object.fromEntries(
    Object.entries(TRANSFORMS).map(([key, transform]): [string, Mover] => [
      key,
      (content, offset) => transform(content, translation(offset)),
    ]),
  ),
};

/**
 * Changes the size or angle of a text or a smart object by its matrix, so that it stays one. The
 * pixels still show the old size and have to be replaced by the caller.
 */
export function transformRecord(record: LayerRecord, matrix: Matrix): void {
  refuseUnmovable(record);
  if (!record.blocks.some(({ key }) => key === 'TySh' || key === 'SoLd' || key === 'SoLE'))
    throw new PsdError('Only texts and smart objects can be resized without becoming a picture');
  if (record.mask.length > 0 || record.blocks.some(({ key }) => key === 'vmsk' || key === 'vsms'))
    throw new PsdError('Layers with a mask cannot be resized here');
  record.blocks = record.blocks.map((block): Block => {
    const transform = TRANSFORMS[block.key];
    if (!transform) return block;
    const content = new Uint8Array(block.content);
    transform(content, matrix);
    return { ...block, content };
  });
}
