import { openPsd } from '../read.js';
import { makePsd, type MadeLayer } from '../samples.js';
import { editStructure, type EditOptions, type PsdEdit } from './edits.js';
import { joined, readStructure, writeStructure, type LayerRecord } from './structure.js';
import { findItem, readTree, within } from './tree.js';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/** Every part of a file with its bytes, by a name that says where it is. */
function partsOf(bytes: Uint8Array): Map<string, string> {
  const file = readStructure(bytes);
  const parts = new Map<string, string>();
  const layer = (name: string, record: LayerRecord) => {
    const { box, channels, blocks, blend, opacity, clipping, flags, mask, ranges } = record;
    parts.set(`${name} box`, JSON.stringify(box));
    parts.set(`${name} settings`, `${hex(blend)} ${opacity} ${clipping} ${flags} ${hex(ranges)}`);
    parts.set(`${name} mask`, hex(mask));
    parts.set(`${name} shortName`, hex(record.shortName));
    for (const { id, data } of channels) parts.set(`${name} channel ${id}`, hex(data));
    for (const { key, content } of blocks) parts.set(`${name} ${key}`, hex(content));
  };
  for (const item of readTree(file.records).flatMap((each) => [...within(each)])) {
    layer(String(item.id), item.record);
    if (item.end) layer(`${item.id} end`, item.end);
  }
  for (const { id, content } of file.resources) parts.set(`resource ${id}`, hex(content));
  for (const { key, content } of file.globals) parts.set(`global ${key}`, hex(content));
  parts.set('start', hex(file.start));
  parts.set('globalMask', hex(file.globalMask));
  parts.set('merged', hex(file.merged));
  return parts;
}

/** The names of all parts that are not the same bytes in both files. */
export function changedParts(before: Uint8Array, after: Uint8Array): string[] {
  const [old, now] = [partsOf(before), partsOf(after)];
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((name) => old.get(name) !== now.get(name))
    .sort();
}

export function edited(bytes: Uint8Array, edits: PsdEdit[], options?: EditOptions) {
  const file = readStructure(bytes);
  const added = editStructure(file, edits, options);
  const after = joined(writeStructure(file));
  return { after, added, changed: changedParts(bytes, after) };
}

export const recordOf = (bytes: Uint8Array, id: number): LayerRecord =>
  findItem(readTree(readStructure(bytes).records), id)!.item.record;

/** The numbers of the layers from back to front, those of a group in brackets behind it. */
export function outline(bytes: Uint8Array): string {
  const write = (items: ReturnType<typeof readTree>): string =>
    items
      .map(({ id, record, children }) => {
        const inside = children ? `(${write(children)})` : '';
        return `${id}${record.clipping ? 'c' : ''}${inside}`;
      })
      .join(' ');
  return write(readTree(readStructure(bytes).records));
}

/** The layers as the reader of the import sees them, by name. */
export function layersOf(bytes: Uint8Array) {
  type Seen = ReturnType<typeof openPsd>['layers'][number];
  const all = (layers: readonly Seen[]): Seen[] =>
    layers.flatMap((layer) => [layer, ...all(layer.children ?? [])]);
  return new Map(all(openPsd(bytes).layers).map((layer) => [layer.name, layer]));
}

export const box = (id: number, left = 0, more: MadeLayer = {}): MadeLayer => ({
  ...{ id, name: `Layer ${id}`, left, top: 0, right: left + 10, bottom: 10 },
  paint: (x, y) => [x * 20, y * 20, id, 255],
  ...more,
});

/** With the lists that Photoshop keeps about the layers of a document. */
export function makeDocument(layers: MadeLayer[], isLarge = false): Uint8Array {
  return makePsd(60, 40, layers, {
    ...{ isLarge, composite: (x, y) => [x, y, 200, 255] },
    resources: {
      layerState: 0,
      idsSeedNumber: 90,
      layerSelectionIds: [layers.at(-1)!.id!],
    },
  });
}
