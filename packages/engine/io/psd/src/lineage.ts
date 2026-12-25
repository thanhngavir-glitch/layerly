import { HEADER_BYTES, PsdError, readHeader } from './limits.js';

export type Fingerprint = {
  /** Names Photoshop gave to the states this file went through, as far as it kept them. */
  states: { own?: string; earlier: string[] };
  /** Everything about the layers that can differ, as a name and a short text. */
  facts: Map<string, string>;
};
export type Origin = 'current' | 'older' | 'unclear';

const BLOCK = '8BIM';
const LARGE_BLOCK = '8B64';
const XMP_RESOURCE = 1060;
/** Blocks whose length takes eight bytes in a PSB. */
const LONG_KEYS = new Set([
  ...['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn'],
  ...['Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD'],
]);
/** Whether a group is open in the panel, the color of its row and its locks. */
const CASUAL_BLOCKS = new Set(['lsct', 'lsdk', 'lclr', 'lspf']);
/** Effects, vector masks, shapes and fills. All versions of Photoshop write these when they exist. */
const CONTENT_BLOCKS = new Set([
  ...['lfx2', 'lmfx', 'lrFX', 'vmsk', 'vsms', 'vscg'],
  ...['SoCo', 'GdFl', 'PtFl'],
]);
const DETAIL = 'block ';

class Reader {
  at = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Moves on, but never out of the file, because a damaged file can declare anything. */
  skip(length: number): number {
    const start = this.at;
    if (length < 0 || start + length > this.bytes.length)
      throw new PsdError('The file is not complete');
    this.at = start + length;
    return start;
  }

  u8 = () => this.view.getUint8(this.skip(1));
  u16 = () => this.view.getUint16(this.skip(2));
  i16 = () => this.view.getInt16(this.skip(2));
  u32 = () => this.view.getUint32(this.skip(4));
  i32 = () => this.view.getInt32(this.skip(4));
  /** A length, which takes eight bytes in some places of a PSB. */
  long = (isLong: boolean) =>
    isLong ? Number(this.view.getBigUint64(this.skip(8))) : this.view.getUint32(this.skip(4));

  take(length: number): Uint8Array {
    const start = this.skip(length);
    return this.bytes.subarray(start, this.at);
  }

  text(length: number): string {
    return String.fromCharCode(...this.take(length));
  }

  /** The end is filled up with zeros. */
  hasBlock(): boolean {
    const start = this.at;
    if (start + 12 > this.bytes.length) return false;
    const signature = this.text(4);
    this.at = start;
    return signature === BLOCK || signature === LARGE_BLOCK;
  }
}

/**
 * Whether everything the file announces is there. While a program is still writing, a file ends
 * too early or has nothing but zeros in it.
 */
export function isComplete(bytes: Uint8Array): boolean {
  try {
    const { isLarge, width, height, channels, bits } = readHeader(bytes);
    const reader = new Reader(bytes);
    reader.skip(HEADER_BYTES);
    reader.skip(reader.u32());
    reader.skip(reader.u32());
    reader.skip(reader.long(isLarge));
    const compression = reader.u16();
    const rows = height * channels;
    if (compression === 0) reader.skip(Math.ceil((width * bits) / 8) * rows);
    else if (compression === 1) {
      let size = 0;
      for (let row = 0; row < rows; row += 1) size += isLarge ? reader.u32() : reader.u16();
      reader.skip(size);
    } else return reader.at < bytes.length;
    return true;
  } catch (error) {
    if (error instanceof PsdError) return false;
    throw error;
  }
}

function statesOf(resources: Uint8Array): Fingerprint['states'] {
  const reader = new Reader(resources);
  while (reader.hasBlock()) {
    reader.skip(4);
    const id = reader.u16();
    const name = reader.u8();
    reader.skip(name + ((name + 1) % 2));
    const content = reader.take(reader.u32());
    if (content.length % 2 && reader.at < resources.length) reader.skip(1);
    if (id !== XMP_RESOURCE) continue;
    const xmp = new TextDecoder().decode(content);
    const own = /xmpMM:InstanceID(?:="|>)([^"<]+)/.exec(xmp)?.[1];
    const all = [...xmp.matchAll(/stEvt:instanceID(?:="|>)([^"<]+)/g)].map(([, state]) => state!);
    return { ...(own && { own }), earlier: all.filter((state) => state !== own) };
  }
  return { earlier: [] };
}

/**
 * Describes the layers of a file, so that files can be compared without drawing them. `digest`
 * gives bytes a name. Photoshop numbers the layers, and a layer keeps its number for good.
 */
export function fingerprint(bytes: Uint8Array, digest: (part: Uint8Array) => string): Fingerprint {
  const { isLarge } = readHeader(bytes);
  const reader = new Reader(bytes);
  reader.skip(HEADER_BYTES);
  reader.skip(reader.u32());
  const states = statesOf(reader.take(reader.u32()));
  const facts: Fingerprint['facts'] = new Map();
  if (reader.long(isLarge) === 0 || reader.long(isLarge) === 0) return { states, facts };

  const layers: { id?: number; found: Map<string, string>; channels: [number, number][] }[] = [];
  const count = Math.abs(reader.i16());
  for (let index = 0; index < count; index += 1) {
    const layer: (typeof layers)[number] = { found: new Map(), channels: [] };
    const { found, channels } = layer;
    found.set('box', [reader.i32(), reader.i32(), reader.i32(), reader.i32()].join());
    for (let left = reader.u16(); left > 0; left -= 1)
      channels.push([reader.i16(), reader.long(isLarge)]);
    reader.skip(4);
    found.set('blend', reader.text(4));
    found.set('opacity', String(reader.u8()));
    found.set('clipping', String(reader.u8()));
    // Layers are hidden and shown all the time, so that says nothing.
    reader.skip(2);
    const extra = new Reader(reader.take(reader.u32()));
    found.set('mask', digest(extra.take(extra.u32())));
    extra.skip(extra.u32());
    const name = extra.u8();
    extra.skip(name + ((4 - ((name + 1) % 4)) % 4));
    while (extra.hasBlock()) {
      extra.skip(4);
      const key = extra.text(4);
      const content = extra.take(extra.long(isLarge && LONG_KEYS.has(key)));
      if (key === 'lyid') layer.id = new Reader(content).u32();
      else if (!CASUAL_BLOCKS.has(key)) found.set(`${DETAIL}${key}`, digest(content));
    }
    layers.push(layer);
  }
  for (const { id, found, channels } of layers) {
    for (const [channel, size] of channels)
      found.set(`pixels ${channel}`, digest(reader.take(size)));
    if (id === undefined) continue;
    facts.set(`${id}`, 'here');
    for (const [name, value] of found) facts.set(`${id}/${name}`, value);
  }
  return { states, facts };
}

/**
 * Tells which of two versions somebody had open when they saved, if it could have been either.
 * Wherever the two differ, the saved file shows which of them it goes back to. One sign of the
 * older version is enough to be careful.
 */
export function originOf(saved: Fingerprint, current: Fingerprint, older: Fingerprint): Origin {
  const { own } = current.states;
  const isKnownState = own !== undefined && saved.states.earlier.includes(own);
  if (isKnownState && ![older.states.own, ...older.states.earlier].includes(own)) return 'current';
  // Versions of Photoshop write some details in different ways, so the rest goes first.
  const signs = { plain: { current: 0, older: 0 }, detail: { current: 0, older: 0 } };
  for (const name of new Set([...current.facts.keys(), ...older.facts.keys()])) {
    const now = current.facts.get(name);
    const before = older.facts.get(name);
    const [layer, property] = name.split('/') as [string, string?];
    // A layer that is gone has no properties. That it is gone is a fact of its own.
    if (now === before || (property && !saved.facts.has(layer))) continue;
    const isDetail = property?.startsWith(DETAIL);
    const isMissing = now === undefined || before === undefined;
    if (isDetail && isMissing && !CONTENT_BLOCKS.has(property!.slice(DETAIL.length))) continue;
    const found = isDetail ? signs.detail : signs.plain;
    const value = saved.facts.get(name);
    if (value === now) found.current += 1;
    if (value === before) found.older += 1;
  }
  for (const { current: forCurrent, older: forOlder } of [signs.plain, signs.detail]) {
    if (forOlder > 0) return 'older';
    if (forCurrent > 0) return 'current';
  }
  return 'unclear';
}
