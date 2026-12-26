/** What only a program can do that has the whole PSD, which is the server. */
import {
  PsdError,
  toDesignNodes,
  walkNodes,
  type DesignNode,
  type PsdManifest,
  type PsdNode,
  type Rect,
} from '@design-studio/psd-io';
import {
  editStructure,
  findItem,
  isBackground,
  readText,
  readTree,
  within,
  type Item,
  type PsdEdit,
  type PsdStructure,
  type TextLayer,
} from '@design-studio/psd-io/save';
import type { PsdLimits, PsdSiblings, PsdText } from './baseline.js';
import { boxAround, type Draft, type DraftNode } from './draft.js';

/** The pictures are still missing. `designs` tells what has to be drawn for each layer. */
export type DraftParts = Omit<Draft, 'hash'> & { designs: ReadonlyMap<DraftNode, DesignNode> };

const LAYER_COMPS = 1065;
const ON_BACKGROUND = 'It is the background of the PSD. Make it a normal layer in Photoshop first.';

export const siblingsOf = (file: PsdStructure): PsdSiblings[] => {
  const all: PsdSiblings[] = [];
  const visit = (items: readonly Item[], parent: number | null) => {
    const clipped = items.filter(({ record }) => record.clipping).map(({ id }) => id);
    all.push({ parent, ids: items.map(({ id }) => id), clipped });
    for (const { id, children } of items) if (children) visit(children, id);
  };
  visit(readTree(file.records), null);
  return all;
};

/** What Photoshop calls the layers of a manifest, which counts them from the back. */
function numbersOf(manifest: PsdManifest, items: readonly Item[]): Map<number, Item> {
  const numbers = new Map<number, Item>();
  const visit = (nodes: readonly PsdNode[], level: readonly Item[]) => {
    if (nodes.length !== level.length) throw new PsdError('The layers of this PSD are not clear');
    nodes.forEach((node, index) => {
      const item = level[index]!;
      numbers.set(node.id, item);
      visit(node.children ?? [], item.children ?? []);
    });
  };
  visit(manifest.children, items);
  return numbers;
}

/** Whether the writer can do something with a layer. Nothing is changed. */
function reasonAgainst(file: PsdStructure, item: Item, edit: PsdEdit): string | undefined {
  const rows = [...within(item)].flatMap(({ record, end }) => (end ? [record, end] : [record]));
  const isMeant = new Set(rows);
  const records = file.records.flatMap((record) =>
    isMeant.has(record) ? [{ ...record, clipping: 0 }] : [],
  );
  try {
    editStructure({ ...file, records, resources: [], globals: [] }, [edit]);
    return undefined;
  } catch (error) {
    if (!(error instanceof PsdError)) throw error;
    return `${error.message}.`;
  }
}

const DOT = { x: 0, y: 0, width: 1, height: 1, data: new Uint8ClampedArray(4) };

function limitsOf(file: PsdStructure, items: readonly Item[]): PsdLimits {
  const [first] = items as [Item];
  if (items.some(({ record }) => isBackground(record))) {
    const reason = ON_BACKGROUND;
    return { name: reason, opacity: reason, locked: reason, move: reason, size: reason };
  }
  const against = (edit: (id: number) => PsdEdit) =>
    items.map((item) => reasonAgainst(file, item, edit(item.id))).find(Boolean);
  const move = against((id) => ({ type: 'move', id, dx: 1, dy: 1 }));
  const size =
    items.length > 1
      ? 'It is one picture of several layers.'
      : first.children
        ? undefined
        : against((id) => ({ type: 'transform', id, matrix: [1, 0, 0, 1, 0, 0], pixels: DOT }));
  const shown = items.filter(({ record }) => !record.clipping);
  const opacity = shown.length > 1 ? 'It is one picture of several layers.' : undefined;
  return { ...(move && { move }), ...(size && { size }), ...(opacity && { opacity }) };
}

/** Describes the texts inside, with why their words cannot be changed. */
function textsOf(item: Item): PsdText[] {
  return [...within(item)].flatMap(({ id, record }) => {
    if (!record.blocks.some(({ key }) => key === 'TySh')) return [];
    const about = { id, key: String(id), name: nameOf(record) };
    try {
      const text = readText(record);
      return [{ ...about, text: text.text, fonts: fontsOf(text), ...reasonOf(text) }];
    } catch (error) {
      if (!(error instanceof PsdError)) throw error;
      return [{ ...about, text: '', fonts: [], reason: `${error.message}.` }];
    }
  });
}

const fontsOf = ({ runs }: TextLayer) => [...new Set(runs.map(({ font }) => font))];
const reasonOf = ({ runs }: TextLayer) =>
  runs.some(({ others, scale }) => others.length > 0 || scale[0] !== 1 || scale[1] !== 1) && {
    reason: 'It has settings that only Photoshop can draw.',
  };

function nameOf({ blocks, shortName }: Item['record']): string {
  const long = blocks.find(({ key }) => key === 'luni')?.content;
  if (!long) return new TextDecoder().decode(shortName.subarray(1, 1 + shortName[0]!));
  const view = new DataView(long.buffer, long.byteOffset, long.byteLength);
  const units = Array.from({ length: view.getUint32(0) }, (_, at) => view.getUint16(4 + at * 2));
  return String.fromCharCode(...units).replace(/\0+$/, '');
}

/**
 * Describes how a design file shows a PSD. `file` is missing when the PSD cannot be changed, and
 * `problem` tells why.
 */
export function draftOf(
  manifest: PsdManifest,
  source: { file: PsdStructure } | { problem: string },
): DraftParts {
  const { width, height } = manifest;
  const { nodes } = toDesignNodes(manifest.children);
  const size = { width, height };
  const designs = new Map<DraftNode, DesignNode>();
  const add = (design: DesignNode, facts: Omit<DraftNode, keyof ReturnType<typeof commonOf>>) => {
    const children = design.children?.map(convert);
    const draft: DraftNode = { ...commonOf(design), ...facts, ...(children && { children }) };
    designs.set(draft, design);
    return draft;
  };
  let convert: (design: DesignNode) => DraftNode;
  if ('problem' in source) {
    const { problem } = source;
    const nothing = { baked: 1, texts: [], limits: {}, leftOut: 0, members: [], shown: [] };
    convert = (design) => add(design, { id: design.id, layerKind: 'pixel', ...nothing });
    const drafts = nodes.map(convert);
    return { ...{ size, problem, siblings: [], hasComps: false }, nodes: drafts, designs };
  }
  const { file } = source;
  const items = readTree(file.records);
  const numbers = numbersOf(manifest, items);
  const known = new Map([...walkNodes(manifest.children)].map(({ node }) => [node.id, node]));
  const layersIn = (design: DesignNode): number[] => {
    if (design.children) return [design.id, ...design.children.flatMap(layersIn)];
    if (design.picture?.kind !== 'merged') return [design.id];
    return design.picture.layers.flatMap((id) =>
      [...walkNodes([known.get(id)!])].map(({ node }) => node.id),
    );
  };
  convert = (design) => {
    const { id, picture, children } = design;
    const merged = picture?.kind === 'merged' ? picture : undefined;
    const layers = merged?.layers ?? [id];
    const order = new Map([...numbers.keys()].map((each, index) => [each, index]));
    const own = [...layers].sort((a, b) => order.get(a)! - order.get(b)!);
    const members = own.map((each) => numbers.get(each)!);
    const all = [...walkNodes(layers.map((each) => known.get(each)!))];
    const seen = new Set(
      merged
        ? [...walkNodes(merged.nodes)]
            .filter(({ node, parents }) => [node, ...parents].every(({ visible }) => visible))
            .map(({ node }) => node.id)
        : layersIn(design),
    );
    const node = known.get(id)!;
    const base = numbers.get(layers[0]!)!;
    return add(design, {
      id: numbers.get(id)!.id,
      layerKind: node.kind,
      members: members.map((each) => each.id),
      shown: (merged?.shown ?? [id]).map((each) => numbers.get(each)!.id),
      baked: children ? 1 : base.record.opacity / 255,
      texts: children ? [] : members.flatMap(textsOf),
      limits: limitsOf(file, members),
      leftOut: all.filter(({ node: each }) => !seen.has(each.id)).length,
    });
  };
  return {
    ...{ size, siblings: siblingsOf(file), nodes: nodes.map(convert), designs },
    background: items.find(({ record }) => isBackground(record))?.id,
    hasComps: file.resources.some(({ id }) => id === LAYER_COMPS),
  };
}

function commonOf({ name, visible, locked, opacity, picture, children, ...rest }: DesignNode) {
  const { x, y, width, height } = rest;
  return {
    ...{ name, visible, locked, opacity, box: { x, y, width, height } },
    kind: children
      ? ('group' as const)
      : picture?.kind === 'merged'
        ? ('merged' as const)
        : ('layer' as const),
  };
}

export type DrawnPicture = { hash: string; box: Rect };

/** Puts the pictures in. Layers that turn out to show nothing are left out. */
export function withPictures(
  hash: string,
  { designs, nodes, ...rest }: DraftParts,
  pictureOf: (design: DesignNode) => DrawnPicture | undefined,
): Draft {
  const finish = (draft: DraftNode): DraftNode[] => {
    if (!draft.children) {
      const picture = pictureOf(designs.get(draft)!);
      return picture ? [{ ...draft, box: picture.box, picture: picture.hash }] : [];
    }
    const children = draft.children.flatMap(finish);
    const box = boxAround(children);
    const leftOut = draft.leftOut + draft.children.length - children.length;
    return box ? [{ ...draft, box, leftOut, children }] : [];
  };
  return { ...rest, hash, nodes: nodes.flatMap(finish) };
}

/** A PSD with nothing but one layer or group in it, or several, to draw them on their own. */
export function only(file: PsdStructure, ids: readonly number[]): PsdStructure {
  const items = readTree(file.records);
  const rows = new Set(
    ids.flatMap((id) => {
      const place = findItem(items, id);
      if (!place) throw new PsdError(`The file has no layer with the number ${id}`);
      return [...within(place.item)].flatMap(({ record, end }) => (end ? [end, record] : [record]));
    }),
  );
  const records = file.records.flatMap((record) => (rows.has(record) ? [{ ...record }] : []));
  return { ...file, records };
}
