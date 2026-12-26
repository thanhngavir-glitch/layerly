import { Reader } from '../byte-reader.js';
import { PsdError } from '../limits.js';
import { blockOf, type LayerRecord } from './structure.js';

/** A layer, or a group with everything in it. */
export type Item = {
  /** The number that Photoshop gave to the layer. It stays the same for as long as the layer exists. */
  id: number;
  record: LayerRecord;
  /** The row that a group ends with, which lies below its layers. */
  end?: LayerRecord;
  /** From back to front. */
  children?: Item[];
};

const DIVIDER = 3;

function sectionOf(record: LayerRecord): number {
  const block = blockOf(record, 'lsct', 'lsdk');
  return block ? new Reader(block.content).u32() : 0;
}

export function idOf(record: LayerRecord): number {
  const block = blockOf(record, 'lyid');
  if (!block)
    throw new PsdError(
      'The layers of this file have no numbers. Save it once with a newer Photoshop and try again',
    );
  return new Reader(block.content).u32();
}

export function readTree(records: readonly LayerRecord[]): Item[] {
  const open: { end?: LayerRecord; children: Item[] }[] = [{ children: [] }];
  const ids = new Set<number>();
  for (const record of records) {
    const section = sectionOf(record);
    if (section === DIVIDER) {
      open.push({ end: record, children: [] });
      continue;
    }
    const id = idOf(record);
    if (ids.has(id)) throw new PsdError('Two layers of this file have the same number');
    ids.add(id);
    const item: Item = { id, record };
    if (section === 1 || section === 2) {
      const { end, children } = open.pop()!;
      if (!end) throw new PsdError('The groups of this file are damaged');
      Object.assign(item, { end, children });
    }
    open.at(-1)!.children.push(item);
  }
  if (open.length !== 1) throw new PsdError('The groups of this file are damaged');
  return open[0]!.children;
}

export function writeTree(items: readonly Item[]): LayerRecord[] {
  return items.flatMap(({ record, end, children }) =>
    end ? [end, ...writeTree(children!), record] : [record],
  );
}

export type Place = { item: Item; siblings: Item[]; index: number; parents: Item[] };

export function findItem(items: Item[], id: number, parents: Item[] = []): Place | undefined {
  for (const [index, item] of items.entries()) {
    if (item.id === id) return { item, siblings: items, index, parents };
    const inside = item.children && findItem(item.children, id, [...parents, item]);
    if (inside) return inside;
  }
  return undefined;
}

/** A layer and everything inside it. */
export function* within(item: Item): Generator<Item> {
  yield item;
  for (const child of item.children ?? []) yield* within(child);
}
