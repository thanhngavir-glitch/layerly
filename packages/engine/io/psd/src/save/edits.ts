import { Reader } from '../byte-reader.js';
import { PsdError } from '../limits.js';
import { made } from './bytes.js';
import { dropLinkedFiles } from './linked-files.js';
import { moveRecord, transformRecord, type Matrix, type MoveOptions, type Offset } from './move.js';
import { renameLikeText, renameRecord } from './names.js';
import { makeRecord, type NewLayer } from './new-layer.js';
import { setPixels, type PlacedPixels } from './pixels.js';
import { blockOf, RESOURCE, setBlock, type LayerRecord, type PsdStructure } from './structure.js';
import { changeText, textIndex, type TextFrames } from './text.js';
import { findItem, idOf, readTree, within, writeTree, type Item, type Place } from './tree.js';

/** Where a layer goes: right on top of a sibling, or below all of them when that is `null`. */
export type Target = { parent: number | null; above: number | null };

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
  /** The pixels are cut to what can be seen of the text, without its effects. */
  | { type: 'text'; id: number; text: string; pixels: PlacedPixels; frames?: TextFrames }
  | { type: 'transform'; id: number; matrix: Matrix; pixels: PlacedPixels };

export type EditOptions = {
  /**
   * Photoshop keeps the lines of all texts in a block of the document, besides what each text
   * says itself. Without it, Photoshop offers to draw all texts again from their own settings,
   * which is how it finds out about texts that were changed here.
   */
  keepsTextCache?: boolean;
};

const HIDDEN = 2;
const TRANSPARENCY_LOCKED = 1;
/** Transparency, pixels and place. The highest bit is what newer versions write for all of them. */
const ALL_LOCKS = 7;
const KNOWN_LOCKS = 0x80000007;
const TEXT_CACHE = 'Txt2';

/** Changes a file that was taken apart. Returns the numbers of the new layers, in their order. */
export function editStructure(
  file: PsdStructure,
  edits: readonly PsdEdit[],
  { keepsTextCache = false }: EditOptions = {},
): number[] {
  const { header } = file;
  const items = readTree(file.records);
  const ids = nextNumbers(file);
  const added: number[] = [];
  const deleted: LayerRecord[] = [];
  let areTextsChanged = false;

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
        insert({ id, record: makeRecord(layer, id, ids.nextText(), header) }, edit);
        areTextsChanged ||= Boolean(layer.text);
        added.push(id);
        break;
      }
      case 'text': {
        const { record } = findChangeable(edit.id).item;
        changeText(record, edit.text, edit.frames);
        renameLikeText(record, edit.text);
        setPixels(record, edit.pixels, header.isLarge);
        areTextsChanged = true;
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
  if (areTextsChanged && !keepsTextCache)
    file.globals = file.globals.filter(({ key }) => key !== TEXT_CACHE);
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
function nextNumbers({ resources, records }: PsdStructure) {
  const seed = resources.find(({ id }) => id === RESOURCE.idSeed)?.content;
  let last = Math.max(
    seed?.length === 4 ? new Reader(seed).u32() : 0,
    ...records.filter((record) => blockOf(record, 'lyid')).map(idOf),
  );
  let lastText = -1;
  return {
    next: () => (last += 1),
    nextText: () => {
      if (lastText < 0) lastText = Math.max(-1, ...records.map((each) => textIndex(each) ?? -1));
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
