import { Reader } from '../byte-reader.js';
import { PsdError } from '../limits.js';
import { made } from './bytes.js';
import { copyItem } from './copy.js';
import { dropLinkedFiles } from './linked-files.js';
import { moveRecord, transformRecord, type Matrix, type MoveOptions, type Offset } from './move.js';
import { renameLikeText, renameRecord } from './names.js';
import { makeGroup, makeRecord, type NewLayer } from './new-layer.js';
import { setPixels, type PlacedPixels } from './pixels.js';
import { blockOf, RESOURCE, setBlock, type LayerRecord, type PsdStructure } from './structure.js';
import { countCachedTexts, updateTextCache, type ChangedText } from './text-cache.js';
import { changeText, readText, textIndex, textOf, type TextFrames } from './text.js';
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
  /** Where the box ends from now on, so that Photoshop does not hide lines that are below it. */
  bottom?: number;
};

/** Layers are named by the numbers that Photoshop gave to them. */
export type PsdEdit =
  | { type: 'rename'; id: number; name: string }
  | { type: 'show'; id: number; visible: boolean }
  | { type: 'opacity'; id: number; opacity: number }
  | { type: 'lock'; id: number; locked: boolean }
  | { type: 'delete'; id: number }
  /** Layers that are clipped to it stay and are let go, unless `withClipped` takes them along. */
  | ({ type: 'place'; id: number; withClipped?: boolean } & Target)
  /** A duplicate of a layer, or of a group with everything in it. `withClipped` as for `place`. */
  | ({ type: 'copy'; id: number; withClipped?: boolean } & Target)
  /** A new group with nothing in it. */
  | ({ type: 'group'; name: string; opacity?: number } & Target)
  | ({ type: 'move'; id: number } & Offset & MoveOptions)
  | ({ type: 'add'; layer: NewLayer } & Target)
  | TextEdit
  | { type: 'transform'; id: number; matrix: Matrix; pixels: PlacedPixels };

const HIDDEN = 2;
const TRANSPARENCY_LOCKED = 1;
/** Photoshop has a lock of its own for all, besides those for transparency, pixels and place. */
const LOCKED = 0x80000000;
const KNOWN_LOCKS = 0x80000007;

/**
 * Changes a file that was taken apart. Returns the numbers of the new layers in the order of the
 * edits. A copied group comes before the layers in it, which are listed from back to front, each
 * group again before its own.
 */
export function editStructure(file: PsdStructure, edits: readonly PsdEdit[]): number[] {
  const { header } = file;
  const items = readTree(file.records);
  const ids = nextNumbers(file);
  const added: number[] = [];
  const deleted: LayerRecord[] = [];
  const changedTexts = new Map<LayerRecord, ChangedText>();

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
  const insert = ([item, ...clipped]: [Item, ...Item[]], { parent, above }: Target) => {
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
      if ([item, ...clipped].some(({ children }) => children))
        throw new PsdError('A group cannot be put between clipped layers');
      item.record.clipping = 1;
    }
    siblings.splice(at, 0, item, ...clipped);
    if (at === 0) release(siblings, 0);
  };
  /** Somewhere else it would be cut to a layer that it has nothing to do with. */
  const releaseFrom = (base: Item | undefined, item: Item) => {
    const now = find(item.id);
    if (base && baseOf(now) !== base && !now.siblings[now.index + 1]?.record.clipping)
      item.record.clipping = 0;
  };
  const remove = ({ item, siblings, index }: Place, count = 1) => {
    siblings.splice(index, count);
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
        const clipped = edit.withClipped ? clippedTo(place) : [];
        const inside = [place.item, ...clipped].flatMap((each) =>
          [...within(each)].map(({ id }) => id),
        );
        if ([edit.parent, edit.above].some((id) => id !== null && inside.includes(id)))
          throw new PsdError('A layer cannot be put into itself');
        const base = baseOf(place);
        remove(place, 1 + clipped.length);
        insert([place.item, ...clipped], edit);
        releaseFrom(base, place.item);
        break;
      }
      case 'copy': {
        const place = findChangeable(edit.id);
        const base = baseOf(place);
        const copyOf = (item: Item) =>
          copyItem(item, ids, (from, to) => {
            if (blockOf(from, 'TySh'))
              changedTexts.set(to, copiedText(from, changedTexts.get(from)));
          });
        const copy = copyOf(place.item);
        const clipped = edit.withClipped ? clippedTo(place).map(copyOf) : [];
        insert([copy, ...clipped], edit);
        releaseFrom(base, copy);
        for (const each of [copy, ...clipped]) added.push(...[...within(each)].map(({ id }) => id));
        break;
      }
      case 'group': {
        const id = ids.next();
        insert([{ id, ...makeGroup(edit, id, ids.next(), header), children: [] }], edit);
        added.push(id);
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
        insert([{ id, record }], edit);
        if (layer.text) changedTexts.set(record, {});
        added.push(id);
        break;
      }
      case 'text': {
        const { record } = findChangeable(edit.id).item;
        const known = changedTexts.get(record) ?? { before: textOf(record) };
        if (known.before === textOf(record) && !known.lengths)
          changedTexts.set(record, { ...known, lengths: edit.lengths });
        // The styles cannot be followed over two changes, so this one fits nothing in the document.
        else if (known.before !== undefined) changedTexts.set(record, { ...known, before: '' });
        if (edit.bottom !== undefined) {
          const down = edit.bottom - (readText(record).box?.bottom ?? 0);
          const now = changedTexts.get(record)!;
          changedTexts.set(record, { ...now, down: (now.down ?? 0) + down });
        }
        changeText(record, edit.text, edit.frames, edit.lengths, edit.bottom);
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
  if (added.length > 0) setSeed(file, ids.last());
  updateSelected(file);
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

/** The layers that are cut to this one, which lie right above it. */
function clippedTo({ item, siblings, index }: Place): Item[] {
  if (item.record.clipping) return [];
  const above = siblings.slice(index + 1);
  const end = above.findIndex(({ record }) => !record.clipping);
  return end < 0 ? above : above.slice(0, end);
}

/** What the document has to know about the copy of a text. */
function copiedText(from: LayerRecord, known: ChangedText | undefined): ChangedText {
  // Nothing knows about a text that is new itself, so its copy is one more new text.
  if (known && known.before === undefined) return {};
  return { before: textOf(from), copyOf: textIndex(from), ...known };
}

export function isBackground(record: LayerRecord): boolean {
  const source = blockOf(record, 'lnsr');
  return source !== undefined && new Reader(source.content).text(4) === 'bgnd';
}

function lock(record: LayerRecord, isLocked: boolean): void {
  const block = blockOf(record, 'lspf');
  const now = block ? new Reader(block.content).u32() : 0;
  const locks = (now & ~KNOWN_LOCKS) | (isLocked ? LOCKED : 0);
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
    last: () => last,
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

function setSeed(file: PsdStructure, last: number): void {
  file.resources = file.resources.map((resource) =>
    resource.id === RESOURCE.idSeed && resource.content.length === 4
      ? { ...resource, content: made((writer) => writer.u32(last)) }
      : resource,
  );
}

/** Photoshop selects these layers when it opens the file. */
function updateSelected(file: PsdStructure): void {
  const left = new Set(file.records.filter((record) => blockOf(record, 'lyid')).map(idOf));
  file.resources = file.resources.map((resource) => {
    const { id, content } = resource;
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
