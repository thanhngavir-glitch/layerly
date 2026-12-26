import { Reader } from '../byte-reader.js';
import { PsdError } from '../limits.js';
import { made } from './bytes.js';
import { dropLinkedFiles } from './linked-files.js';
import { moveRecord, transformRecord, type Matrix, type MoveOptions, type Offset } from './move.js';
import { renameLikeText, renameRecord } from './names.js';
import { makeRecord, type NewLayer } from './new-layer.js';
import { setPixels, type PlacedPixels } from './pixels.js';
import { blockOf, RESOURCE, setBlock, type LayerRecord, type PsdStructure } from './structure.js';
import { countCachedTexts, updateTextCache } from './text-cache.js';
import { changeText, textIndex, textOf, type TextFrames } from './text.js';
import { findItem, idOf, readTree, within, writeTree, type Item, type Place } from './tree.js';

/** Where a layer goes: right on top of a sibling, or below all of them when that is `null`. */
export type Target = { parent: number | null; above: number | null };

export type TextEdit = {
  type: 'text';
  id: number;
  text: string;
  /** Cut to what can be seen of the text, without its effects. */
  pixels: PlacedPixels;
  frames?: TextFrames;
  /**
   * How many characters each style of the text has now, in the order of the styles. Otherwise all
   * that is new gets the style of the place where the text starts to differ.
   */
  lengths?: readonly number[];
};

/** Layers are named by the numbers that Photoshop gave to them. */
export type PsdEdit =
  | { type: 'rename'; id: number; name: string }
  | { type: 'show'; id: number; visible: boolean }
  | { type: 'opacity'; id: number; opacity: number }
  | { type: 'lock'; id: number; locked: boolean }
  | { type: 'delete'; id: number }
  | ({ type: 'place'; id: number } & Target)
  | ({ type: 'move'; id: number } & Offset & MoveOptions)
  | ({ type: 'add'; layer: NewLayer } & Target)
  | TextEdit
  | { type: 'transform'; id: number; matrix: Matrix; pixels: PlacedPixels };

const HIDDEN = 2;
const TRANSPARENCY_LOCKED = 1;
/** Transparency, pixels and place. The highest bit is what newer versions write for all of them. */
const ALL_LOCKS = 7;
const KNOWN_LOCKS = 0x80000007;

/** Changes a file that was taken apart. Returns the numbers of the new layers, in their order. */
export function editStructure(file: PsdStructure, edits: readonly PsdEdit[]): number[] {
  const { header } = file;
  const items = readTree(file.records);
  const ids = nextNumbers(file);
  const added: number[] = [];
  const deleted: LayerRecord[] = [];
  const changedTexts = new Map<LayerRecord, { before?: string; lengths?: readonly number[] }>();

  const find = (id: number): Place => {
    const place = findItem(items, id);
    if (!place) throw new PsdError(`The file has no layer with the number ${id}`);
    return place;
  };
  const findChangeable = (id: number): Place => {
    const place = find(id);
    if (isBackground(place.item.record))
      throw new PsdError('The background has to become a layer in Photoshop before it can change');
    return place;
  };
  const insert = (item: Item, { parent, above }: Target) => {
    const group = parent === null ? undefined : find(parent).item;
    if (group && !group.children) throw new PsdError('Layers can only be put into groups');
    const siblings = group?.children ?? items;
    const at = above === null ? 0 : siblings.findIndex(({ id }) => id === above) + 1;
    if (above !== null && at === 0)
      throw new PsdError(`The file has no layer number ${above} there`);
    if (siblings[at] && isBackground(siblings[at].record))
      throw new PsdError('Nothing can be put below the background');
    // Photoshop clips what is dropped between a layer and those that are clipped to it.
    if (siblings[at]?.record.clipping) {
      if (item.children) throw new PsdError('A group cannot be put between clipped layers');
      item.record.clipping = 1;
    }
    siblings.splice(at, 0, item);
    if (at === 0) release(siblings, 0);
  };
  const remove = ({ item, siblings, index }: Place) => {
    siblings.splice(index, 1);
    if (!item.record.clipping) release(siblings, index);
  };

  for (const edit of edits) {
    switch (edit.type) {
      case 'rename':
        renameRecord(findChangeable(edit.id).item.record, edit.name);
        break;
      case 'show': {
        const { record } = find(edit.id).item;
        record.flags = edit.visible ? record.flags & ~HIDDEN : record.flags | HIDDEN;
        break;
      }
      case 'opacity':
        if (!(edit.opacity >= 0 && edit.opacity <= 1))
          throw new PsdError('The opacity has to be between 0 and 1');
        findChangeable(edit.id).item.record.opacity = Math.round(edit.opacity * 255);
        break;
      case 'lock':
        lock(findChangeable(edit.id).item.record, edit.locked);
        break;
      case 'delete': {
        const place = find(edit.id);
        if (file.resources.some(({ id }) => id === RESOURCE.comps))
          throw new PsdError('Layers cannot be deleted while the file has layer comps');
        remove(place);
        deleted.push(...[...within(place.item)].map(({ record }) => record));
        break;
      }
      case 'place': {
        const place = findChangeable(edit.id);
        const inside = [...within(place.item)].map(({ id }) => id);
        if ([edit.parent, edit.above].some((id) => id !== null && inside.includes(id)))
          throw new PsdError('A layer cannot be put into itself');
        const base = baseOf(place);
        remove(place);
        insert(place.item, edit);
        // Somewhere else it would be cut to a layer that it has nothing to do with.
        const now = find(edit.id);
        if (base && baseOf(now) !== base && !now.siblings[now.index + 1]?.record.clipping)
          place.item.record.clipping = 0;
        break;
      }
      case 'move':
        for (const { record } of within(findChangeable(edit.id).item)) {
          if (isBackground(record)) throw new PsdError('The background cannot be moved');
          moveRecord(record, edit, header, edit);
        }
        break;
      case 'add': {
        const id = ids.next();
        const { layer } = edit;
        const record = makeRecord(layer, id, layer.text ? ids.nextText() : 0, header);
        insert({ id, record }, edit);
        if (layer.text) changedTexts.set(record, {});
        added.push(id);
        break;
      }
      case 'text': {
        const { record } = findChangeable(edit.id).item;
        const known = changedTexts.get(record);
        if (!known) changedTexts.set(record, { before: textOf(record), lengths: edit.lengths });
        // The styles cannot be followed over two changes, so this one fits nothing in the document.
        else if (known.before !== undefined) changedTexts.set(record, { before: '' });
        changeText(record, edit.text, edit.frames, edit.lengths);
        renameLikeText(record, edit.text);
        setPixels(record, edit.pixels, header.isLarge);
        break;
      }
      case 'transform': {
        const { record } = findChangeable(edit.id).item;
        transformRecord(record, edit.matrix);
        setPixels(record, edit.pixels, header.isLarge);
      }
    }
  }
  file.records = writeTree(items);
  updateTextCache(
    file,
    new Map([...changedTexts].filter(([record]) => file.records.includes(record))),
  );
  dropLinkedFiles(file, deleted);
  updateNumbers(file, added);
  return added;
}

/** Without the layer below them, clipped layers would be cut to one they were never clipped to. */
function release(siblings: readonly Item[], from: number): void {
  for (let at = from; siblings[at]?.record.clipping; at += 1) siblings[at]!.record.clipping = 0;
}

/** The layer that a clipped one is cut to. */
function baseOf({ item, siblings, index }: Place): Item | undefined {
  if (!item.record.clipping) return undefined;
  return siblings
    .slice(0, index)
    .filter(({ record }) => !record.clipping)
    .at(-1);
}

export function isBackground(record: LayerRecord): boolean {
  const source = blockOf(record, 'lnsr');
  return source !== undefined && new Reader(source.content).text(4) === 'bgnd';
}

function lock(record: LayerRecord, isLocked: boolean): void {
  const block = blockOf(record, 'lspf');
  const now = block ? new Reader(block.content).u32() : 0;
  const locks = (now & ~KNOWN_LOCKS) | (isLocked ? ALL_LOCKS : 0);
  setBlock(
    record,
    'lspf',
    made((writer) => writer.u32(locks >>> 0)),
  );
  record.flags = isLocked
    ? record.flags | TRANSPARENCY_LOCKED
    : record.flags & ~TRANSPARENCY_LOCKED;
}

/** Photoshop remembers the highest number it gave to a layer, also of those that were deleted. */
function nextNumbers(file: PsdStructure) {
  const { resources, records } = file;
  const seed = resources.find(({ id }) => id === RESOURCE.idSeed)?.content;
  let last = Math.max(
    seed?.length === 4 ? new Reader(seed).u32() : 0,
    ...records.filter((record) => blockOf(record, 'lyid')).map(idOf),
  );
  let lastText = -1;
  return {
    next: () => (last += 1),
    nextText: () => {
      if (lastText < 0)
        lastText = Math.max(
          countCachedTexts(file) - 1,
          ...records.map((each) => textIndex(each) ?? -1),
        );
      return (lastText += 1);
    },
  };
}

function updateNumbers(file: PsdStructure, added: readonly number[]): void {
  const left = new Set(file.records.filter((record) => blockOf(record, 'lyid')).map(idOf));
  file.resources = file.resources.map((resource) => {
    const { id, content } = resource;
    if (id === RESOURCE.idSeed && added.length > 0 && content.length === 4)
      return { ...resource, content: made((writer) => writer.u32(added.at(-1)!)) };
    if (id === RESOURCE.selected && content.length >= 2) {
      const reader = new Reader(content);
      const selected = Array.from({ length: reader.u16() }, reader.u32);
      const kept = selected.filter((each) => left.has(each));
      if (kept.length === selected.length) return resource;
      return {
        ...resource,
        content: made((writer) => {
          writer.u16(kept.length);
          kept.forEach(writer.u32);
        }),
      };
    }
    return resource;
  });
}
