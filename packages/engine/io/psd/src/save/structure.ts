import { isLongBlock, Reader, type Block } from '../byte-reader.js';
import { HEADER_BYTES, PsdError, readHeader, type PsdHeader } from '../limits.js';
import { made, missingTo, sameBytes, type Writer } from './bytes.js';

export type Box = { top: number; left: number; bottom: number; right: number };
export type Channel = { id: number; data: Uint8Array };

/** One layer, or one of the two rows that a group begins and ends with. */
export type LayerRecord = {
  box: Box;
  channels: Channel[];
  /** The signature and name of the blend mode. */
  blend: Uint8Array;
  opacity: number;
  clipping: number;
  flags: number;
  filler: number;
  mask: Uint8Array;
  ranges: Uint8Array;
  /** The name for programs that do not know Unicode, with its length and the bytes that fill it up. */
  shortName: Uint8Array;
  blocks: Block[];
  /** What the document says about the layer elsewhere, in the order of the layers. */
  linkedGroup: number;
  isEnabled: number;
  isTarget: boolean;
};

export type Resource = { signature: string; id: number; name: Uint8Array; content: Uint8Array };
/** A block of the document, with the zeros behind it. */
export type GlobalBlock = Block & { filling: Uint8Array };

/** A file in its parts. Everything that is not changed stays a view of the bytes it came from. */
export type PsdStructure = {
  header: PsdHeader;
  /** The fixed start and the section for color tables. */
  start: Uint8Array;
  resources: Resource[];
  /** In the order of the file, which is from back to front. */
  records: LayerRecord[];
  /** A negative number of layers says that the stored picture has transparency. */
  hasAlpha: boolean;
  /** With its length. Missing when the section ends with the layers. */
  globalMask: Uint8Array;
  globals: GlobalBlock[];
  /** Whatever follows the blocks, which is nothing in files of Photoshop. */
  rest: Uint8Array;
  /** The stored picture, starting with the way it is packed. */
  merged: Uint8Array;
  /** The layers fill up their section to a multiple of four, but other programs differ. */
  original: { layersLength: number; filling: Uint8Array };
};

export const RESOURCE = {
  target: 1024,
  linkedGroups: 1026,
  thumbnail: 1036,
  idSeed: 1044,
  comps: 1065,
  selected: 1069,
  enabled: 1072,
} as const;

/**
 * Takes a file apart. Refuses what could not be put together again: every layer is written once
 * and has to be the same bytes as before.
 */
export function readStructure(bytes: Uint8Array): PsdStructure {
  const header = readHeader(bytes);
  const { isLarge, bits, colorMode } = header;
  if (colorMode !== 'RGB' || bits !== 8)
    throw new PsdError(
      `Only RGB documents with 8 bits per channel can be changed here. This one is ${colorMode} with ${bits} bits`,
    );
  const reader = new Reader(bytes);
  reader.skip(HEADER_BYTES);
  reader.skip(reader.u32());
  const start = bytes.subarray(0, reader.at);
  const stored = reader.takeWithLength();
  const resources = readResources(stored);
  const section = new Reader(reader.take(reader.long(isLarge)));
  const merged = bytes.subarray(reader.at);
  if (section.isAtEnd()) throw new PsdError('The document has no layers that could be changed');
  const layers = new Reader(section.take(section.long(isLarge)));
  if (layers.isAtEnd()) throw new PsdError('The document has no layers that could be changed');

  const count = layers.i16();
  const records: LayerRecord[] = [];
  const sizes: number[][] = [];
  for (let index = 0; index < Math.abs(count); index += 1) {
    const from = layers.at;
    const { record, lengths } = readRecord(layers, isLarge);
    const to = layers.at;
    layers.at = from;
    const source = layers.take(to - from);
    const again = made((writer) => writeRecord(writer, record, lengths, isLarge));
    if (!sameBytes(source, again))
      throw new PsdError('A layer is stored in a way that cannot be written again safely');
    records.push(record);
    sizes.push(lengths);
  }
  records.forEach((record, index) =>
    record.channels.forEach((channel, at) => (channel.data = layers.take(sizes[index]![at]!))),
  );
  const layersLength = layers.at;
  const filling = layers.takeRest();
  if (filling.some((value) => value !== 0))
    throw new PsdError('There is unknown data behind the layers');
  const from = section.at;
  if (!section.isAtEnd()) section.takeWithLength();
  const to = section.at;
  section.at = from;
  const globalMask = section.take(to - from);
  const { globals, rest } = readGlobals(section, isLarge);

  const structure: PsdStructure = {
    ...{
      header,
      start,
      resources,
      records,
      hasAlpha: count < 0,
      globalMask,
      globals,
      rest,
      merged,
    },
    original: { layersLength, filling },
  };
  readLayerLists(structure);
  const again = made((writer) => writeResources(writer, structure));
  if (!sameBytes(again.subarray(4), stored))
    throw new PsdError('The document is described in a way that cannot be written again safely');
  return structure;
}

function readResources(bytes: Uint8Array): Resource[] {
  const reader = new Reader(bytes);
  const resources: Resource[] = [];
  while (!reader.isAtEnd()) {
    const signature = reader.text(4);
    const id = reader.u16();
    const from = reader.at;
    const length = reader.u8();
    reader.at = from;
    const name = reader.take(length + 1 + missingTo(2, length + 1));
    const content = reader.take(reader.u32());
    reader.skip(missingTo(2, content.length));
    resources.push({ signature, id, name, content });
  }
  return resources;
}

function readRecord(reader: Reader, isLarge: boolean): { record: LayerRecord; lengths: number[] } {
  const box = { top: reader.i32(), left: reader.i32(), bottom: reader.i32(), right: reader.i32() };
  const channels: Channel[] = [];
  const lengths: number[] = [];
  for (let left = reader.u16(); left > 0; left -= 1) {
    channels.push({ id: reader.i16(), data: new Uint8Array() });
    lengths.push(reader.long(isLarge));
  }
  const blend = reader.take(8);
  const [opacity, clipping, flags, filler] = [reader.u8(), reader.u8(), reader.u8(), reader.u8()];
  const extra = new Reader(reader.take(reader.u32()));
  const mask = extra.take(extra.u32());
  const ranges = extra.take(extra.u32());
  const from = extra.at;
  const name = extra.u8();
  extra.at = from;
  const shortName = extra.take(name + 1 + missingTo(4, name + 1));
  const blocks: Block[] = [];
  while (extra.hasBlock()) blocks.push(extra.block(isLarge));
  const record: LayerRecord = {
    ...{ box, channels, blend, opacity, clipping, flags, filler, mask, ranges, shortName, blocks },
    ...{ linkedGroup: 0, isEnabled: 1, isTarget: false },
  };
  return { record, lengths };
}

function readGlobals(
  section: Reader,
  isLarge: boolean,
): { globals: GlobalBlock[]; rest: Uint8Array } {
  const globals: GlobalBlock[] = [];
  while (section.hasBlock()) {
    const block = section.block(isLarge);
    const from = section.at;
    while (section.at - from < 3 && !section.isAtEnd() && !section.hasBlock()) section.skip(1);
    const to = section.at;
    section.at = from;
    globals.push({ ...block, filling: section.take(to - from) });
  }
  const rest = section.takeRest();
  // A block that was read with the wrong length leaves something behind it that is no block.
  if (rest.some((value) => value !== 0) || globals.some(({ filling }) => filling.some(Boolean)))
    throw new PsdError('The document has blocks that cannot be told apart');
  return { globals, rest };
}

/** Some lists of the document have one entry for each layer, so they have to follow the layers. */
function readLayerLists({ resources, records }: PsdStructure): void {
  const contentOf = (id: number) => resources.find((resource) => resource.id === id)?.content;
  const groups = contentOf(RESOURCE.linkedGroups);
  const enabled = contentOf(RESOURCE.enabled);
  const target = contentOf(RESOURCE.target);
  if (
    (groups && groups.length !== records.length * 2) ||
    (enabled && enabled.length !== records.length)
  )
    throw new PsdError('The lists of the document do not fit its layers');
  records.forEach((record, index) => {
    if (groups) record.linkedGroup = groups[index * 2]! * 256 + groups[index * 2 + 1]!;
    if (enabled) record.isEnabled = enabled[index]!;
    record.isTarget = target?.length === 2 && target[0]! * 256 + target[1]! === index;
  });
}

function writeRecord(
  writer: Writer,
  record: LayerRecord,
  lengths: readonly number[],
  isLarge: boolean,
): void {
  const { box, channels, blend, opacity, clipping, flags, filler, mask, ranges, blocks } = record;
  for (const side of [box.top, box.left, box.bottom, box.right]) writer.i32(side);
  writer.u16(channels.length);
  channels.forEach(({ id }, index) => {
    writer.i16(id);
    writer.long(lengths[index]!, isLarge);
  });
  writer.put(blend);
  for (const value of [opacity, clipping, flags, filler]) writer.u8(value);
  const extra = made((inner) => {
    inner.u32(mask.length);
    inner.put(mask);
    inner.u32(ranges.length);
    inner.put(ranges);
    inner.put(record.shortName);
    for (const block of blocks) {
      writeBlockStart(inner, block, isLarge);
      inner.put(block.content);
    }
  });
  writer.u32(extra.length);
  writer.put(extra);
}

function writeBlockStart(writer: Writer, block: Block, isLarge: boolean): void {
  writer.text(block.signature);
  writer.text(block.key);
  writer.long(block.content.length, isLongBlock(block, isLarge));
}

export type WriteOptions = {
  /** Leaves out what is not needed to draw the layers that can be seen. */
  isForDrawing?: boolean;
};

/**
 * Gives the file as a list of parts to be written one after the other. The parts that did not
 * change are views of the file that was read, so nothing large is copied.
 */
export function writeStructure(file: PsdStructure, { isForDrawing = false }: WriteOptions = {}) {
  const { header, start, records, hasAlpha, globalMask, original, rest, merged } = file;
  const { isLarge } = header;
  const resources = made((writer) => writeResources(writer, file));
  const channels = records.flatMap((record) => record.channels.map(({ data }) => data));
  const list = made((writer) => {
    writer.i16(hasAlpha ? -records.length : records.length);
    for (const record of records)
      writeRecord(
        writer,
        record,
        record.channels.map(({ data }) => data.length),
        isLarge,
      );
  });
  const layersLength = list.length + sum(channels);
  const filling =
    layersLength === original.layersLength
      ? original.filling
      : new Uint8Array(missingTo(4, layersLength));
  const globals = (isForDrawing ? [] : file.globals).flatMap((block) => [
    made((writer) => writeBlockStart(writer, block, isLarge)),
    block.content,
    block.filling,
  ]);
  const layerParts = [list, ...channels, filling];
  const lengthBytes = isLarge ? 8 : 4;
  const behind = [globalMask, ...globals, rest];
  const parts = [
    start,
    resources,
    made((writer) => {
      writer.long(lengthBytes + sum(layerParts) + sum(behind), isLarge);
      writer.long(sum(layerParts), isLarge);
    }),
    ...layerParts,
    ...behind,
    isForDrawing ? emptyPicture(header) : merged,
  ];
  return parts.filter(({ length }) => length > 0);
}

/** A stored picture of one color, which takes a few bytes for each row. */
function emptyPicture({ width, height, channels, isLarge }: PsdHeader): Uint8Array {
  const row = made((writer) => {
    for (let left = width; left > 0; left -= 128) {
      writer.u8(left === 1 ? 0 : 257 - Math.min(left, 128));
      writer.u8(0);
    }
  });
  return made((writer) => {
    writer.u16(1);
    for (let index = 0; index < height * channels; index += 1)
      if (isLarge) writer.u32(row.length);
      else writer.u16(row.length);
    for (let index = 0; index < height * channels; index += 1) writer.put(row);
  });
}

const sum = (parts: readonly Uint8Array[]) => parts.reduce((all, { length }) => all + length, 0);

function writeResources(writer: Writer, { resources, records }: PsdStructure): void {
  const lists: Record<number, () => Uint8Array> = {
    [RESOURCE.linkedGroups]: () =>
      made((list) => records.forEach(({ linkedGroup }) => list.u16(linkedGroup))),
    [RESOURCE.enabled]: () => Uint8Array.from(records, ({ isEnabled }) => isEnabled),
    [RESOURCE.target]: () => {
      const index = records.findIndex(({ isTarget }) => isTarget);
      return made((list) => list.u16(index < 0 ? records.length - 1 : index));
    },
  };
  const all = made((inner) => {
    for (const { signature, id, name, content } of resources) {
      const now = lists[id]?.() ?? content;
      inner.text(signature);
      inner.u16(id);
      inner.put(name);
      inner.u32(now.length);
      inner.put(now);
      inner.zeros(missingTo(2, now.length));
    }
  });
  writer.u32(all.length);
  writer.put(all);
}

/** One piece of memory with everything in it, for readers that need that. */
export function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(sum(parts));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

export const blockOf = ({ blocks }: LayerRecord, ...keys: string[]): Block | undefined =>
  blocks.find(({ key }) => keys.includes(key));

export function setBlock(record: LayerRecord, key: string, content: Uint8Array): void {
  const block = { signature: '8BIM', key, content };
  const at = record.blocks.findIndex((each) => each.key === key);
  record.blocks =
    at < 0
      ? [...record.blocks, block]
      : record.blocks.map((each, index) => (index === at ? { ...each, content } : each));
}
