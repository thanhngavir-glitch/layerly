import {
  walkNodes,
  type PsdManifest,
  type PsdNode,
  type PsdPicture,
  type PsdTexts,
  type Rect,
} from './manifest.js';

/** What a version looks like without its pictures. The words are missing when nobody could read them. */
export type PsdLayers = {
  manifest: Pick<PsdManifest, 'width' | 'height' | 'children'>;
  texts?: PsdTexts;
};

/** The most important kind first. */
const KINDS = [
  'other',
  'text',
  'picture',
  'added',
  'removed',
  'moved',
  'look',
  'shown',
  'hidden',
] as const;
export type PsdChangeKind = (typeof KINDS)[number];
export type PsdChange = {
  kind: PsdChangeKind;
  /** The names of its groups and its own, for example `Popup / Buy`. */
  layer: string;
  /** What is different, for people. May be empty. */
  detail: string;
  /** The number of the layer in the newer version. Missing for a removed layer and for the canvas. */
  nodeId?: number;
  /** Where it is, or where it was when it is gone. */
  frame?: Rect;
  before?: PsdPicture;
  after?: PsdPicture;
};
export type PsdComparison = {
  changes: PsdChange[];
  /** The layers of the newer version whose pictures the older one does not have. */
  pictures: number[];
};

type Entry = { node: PsdNode; path: string; text?: string };
type Offset = { x: number; y: number };

const LONGEST_TEXT = 80;
const NOWHERE: Offset = { x: 0, y: 0 };

/**
 * Lists what somebody has to do who has the older version, and nothing that cannot be seen: names,
 * numbers and the order of layers are left out.
 */
export function comparePsd(before: PsdLayers, after: PsdLayers): PsdComparison {
  const older = entriesOf(before);
  const newer = entriesOf(after);
  const pairs = pairUp(older, newer);
  const olderOf = new Map([...pairs].map(([now, old]) => [now.node, old]));
  const kept = new Set([...pairs.values()].map(({ node }) => node));
  const pathOf = new Map([...older, ...newer].map(({ node, path }) => [node, path]));
  const changes: PsdChange[] = [];
  const add = (kind: PsdChangeKind, node: PsdNode, detail = '', old?: PsdNode) =>
    changes.push({
      ...{ kind, layer: pathOf.get(node)!, detail, frame: boxOf(node) },
      ...(kind !== 'removed' && { nodeId: node.id }),
      ...(kind === 'removed'
        ? node.picture && { before: node.picture }
        : {
            ...(old?.picture && { before: old.picture }),
            ...(node.picture && { after: node.picture }),
          }),
    });

  const { width, height } = after.manifest;
  const isResized = width !== before.manifest.width || height !== before.manifest.height;
  if (isResized)
    changes.push({
      ...{ kind: 'other', layer: 'Canvas' },
      detail: `${sizeOf(before.manifest)} → ${sizeOf(after.manifest)}`,
    });

  // From the front to the back, like the list of layers.
  for (const now of [...newer].reverse()) {
    const old = pairs.get(now);
    if (!old || !(isSeen(now.node) || isSeen(old.node))) continue;
    for (const [kind, detail] of differences(old, now)) add(kind, now.node, detail, old.node);
  }
  for (const node of wholly(after.manifest.children, (each) => !olderOf.has(each)))
    add('added', node, placeOf(node));
  for (const node of wholly(before.manifest.children, (each) => !kept.has(each)))
    add('removed', node);

  const oldNodeOf = (node: PsdNode) => olderOf.get(node)?.node;
  // A canvas that grew around everything has moved nothing in it.
  if (!(isResized && sharedMove(after.manifest.children, oldNodeOf)))
    for (const [node, by] of moves(after.manifest.children, oldNodeOf)) {
      const { x, y } = boxOf(node);
      const old = node.children ? { x: x - by.x, y: y - by.y } : boxOf(oldNodeOf(node)!);
      add('moved', node, `${pointOf(old)} → ${pointOf({ x, y })}`, oldNodeOf(node));
    }

  const rank = ({ kind }: PsdChange) => KINDS.indexOf(kind);
  return {
    changes: changes.sort((one, other) => rank(one) - rank(other)),
    pictures: newer.flatMap(({ node }) =>
      node.picture && node.picture.hash !== oldNodeOf(node)?.picture?.hash ? [node.id] : [],
    ),
  };
}

const entriesOf = ({ manifest, texts }: PsdLayers): Entry[] =>
  [...walkNodes(manifest.children)].map(({ node, parents }) => ({
    node,
    path: [...parents, node].map(({ name }) => name.trim() || 'Unnamed').join(' / '),
    text: node.kind === 'text' ? texts?.[node.id] : undefined,
  }));

// ---- Which layer was which

/** Goes from the certain signs to the weaker ones. Each layer is only taken once. */
function pairUp(older: readonly Entry[], newer: readonly Entry[]): Map<Entry, Entry> {
  const pairs = new Map<Entry, Entry>();
  const left = { older: new Set(older), newer: new Set(newer) };
  const take = (now: Entry, old: Entry) => {
    pairs.set(now, old);
    left.newer.delete(now);
    left.older.delete(old);
  };
  const byId = pairsById(older, newer);
  // In a file that a program wrote anew, the numbers are there but belong to other layers.
  const paths = new Set(newer.map(({ path }) => path));
  const doubtful = byId.filter(([now, old]) => now.path !== old.path && paths.has(old.path));
  if (doubtful.length * 2 <= byId.length)
    for (const [now, old] of byId)
      if (now.node.name === old.node.name || now.node.kind === old.node.kind) take(now, old);

  const signs: ((entry: Entry) => string | undefined)[] = [
    ({ path, node }) => `${path} ${node.picture?.hash} ${pointOf(boxOf(node))}`,
    ({ path, node }) => `${path} ${node.picture?.hash}`,
    ({ path }) => path,
    ({ node }) => node.picture && `${node.name} ${node.picture.hash}`,
  ];
  for (const sign of signs) {
    const waiting = new Map<string, Entry[]>();
    const keyOf = (entry: Entry) => {
      const key = sign(entry);
      return key && `${isGroup(entry)} ${key}`;
    };
    for (const old of left.older) {
      const key = keyOf(old);
      if (!key) continue;
      if (!waiting.has(key)) waiting.set(key, []);
      waiting.get(key)!.push(old);
    }
    for (const now of left.newer) {
      const old = waiting.get(keyOf(now) ?? '')?.shift();
      if (old) take(now, old);
    }
  }
  return pairs;
}

const isGroup = ({ node }: Entry) => node.children !== undefined;

function pairsById(older: readonly Entry[], newer: readonly Entry[]): [Entry, Entry][] {
  /** A number that is there twice says nothing. */
  const unique = (entries: readonly Entry[]) => {
    const found = new Map<number, Entry | undefined>();
    for (const entry of entries) {
      const id = entry.node.photoshopId;
      if (id !== undefined) found.set(id, found.has(id) ? undefined : entry);
    }
    return found;
  };
  const before = unique(older);
  return [...unique(newer)].flatMap(([id, now]): [Entry, Entry][] => {
    const old = before.get(id);
    return now && old && isGroup(now) === isGroup(old) ? [[now, old]] : [];
  });
}

// ---- What is different

function* differences(old: Entry, now: Entry): Generator<[PsdChangeKind, string]> {
  const [was, is] = [old.node, now.node];
  const looks: string[] = [];
  const percent = ({ opacity }: PsdNode) => `${Math.round(opacity * 100)}%`;
  if (percent(was) !== percent(is)) looks.push(`Opacity ${percent(was)} → ${percent(is)}`);
  if (was.blend !== is.blend) looks.push(`Blending ${was.blend} → ${is.blend}`);
  if (was.clipped !== is.clipped) looks.push(is.clipped ? 'Clipped now' : 'Not clipped any more');
  if (was.mask?.picture?.hash !== is.mask?.picture?.hash || was.mask?.outside !== is.mask?.outside)
    looks.push('Mask');

  if (old.text !== undefined && now.text !== undefined && old.text !== now.text)
    yield ['text', `${quoted(old.text)} → ${quoted(now.text)}`];
  else if (was.picture?.hash !== is.picture?.hash) {
    const isKnown = was.source !== undefined && is.source !== undefined;
    // Without knowing the pixels themselves, another opacity explains another picture.
    if (isKnown ? was.source !== is.source : looks.length === 0) {
      const [from, to] = [sizeOf(boxOf(was)), sizeOf(boxOf(is))];
      yield ['picture', from === to ? '' : `${from} → ${to}`];
    } else if (looks.length === 0) looks.push('Effects or mask');
  }
  if (looks.length > 0) yield ['look', looks.join(', ')];
  if (was.visible !== is.visible) yield [is.visible ? 'shown' : 'hidden', ''];
}

/** The outermost of these nodes with nothing but such nodes in them. */
function wholly(nodes: readonly PsdNode[], isMeant: (node: PsdNode) => boolean): PsdNode[] {
  return [...nodes].reverse().flatMap((node) => {
    const isWhole = isMeant(node) && leavesOf(node).every(isMeant);
    if (isWhole) return isSeen(node) ? [node] : [];
    return wholly(node.children ?? [], isMeant);
  });
}

const leavesOf = (node: PsdNode): PsdNode[] => node.children?.flatMap(leavesOf) ?? [node];
/** An empty layer cannot be seen, while one that adjusts others has no picture of its own. */
const isSeen = (node: PsdNode): boolean =>
  leavesOf(node).some(({ picture, kind }) => picture || kind === 'adjustment' || kind === 'fill');

// ---- What moved

/** A group whose layers moved together counts once. */
function moves(
  nodes: readonly PsdNode[],
  oldOf: (node: PsdNode) => PsdNode | undefined,
): [PsdNode, Offset][] {
  return [...nodes].reverse().flatMap((node): [PsdNode, Offset][] => {
    if (!node.children) {
      const by = moveOf(node, oldOf(node));
      return by ? [[node, by]] : [];
    }
    const together = sharedMove(node.children, oldOf);
    return together ? [[node, together]] : moves(node.children, oldOf);
  });
}

function moveOf(now: PsdNode, old: PsdNode | undefined): Offset | undefined {
  if (!now.picture || !old?.picture || isAnchored(old.picture, now.picture)) return undefined;
  const isSameSize = sizeOf(old.picture) === sizeOf(now.picture);
  // A shadow grows a picture to one side, and the layer is still where it was.
  if (!isSameSize && old.source !== undefined && old.source === now.source) return undefined;
  return offsetOf(old.picture, now.picture);
}

/** How far all layers in these nodes went, if it is the same for two or more. */
function sharedMove(
  nodes: readonly PsdNode[],
  oldOf: (node: PsdNode) => PsdNode | undefined,
): Offset | undefined {
  const both = nodes.flatMap(leavesOf).flatMap((node) => {
    const old = oldOf(node)?.picture;
    return node.picture && old ? [{ old, now: node.picture }] : [];
  });
  const first = both.find(({ old, now }) => sizeOf(old) === sizeOf(now));
  if (!first || both.length < 2) return undefined;
  const by = offsetOf(first.old, first.now);
  if (by.x === 0 && by.y === 0) return undefined;
  return both.every(({ old, now }) => isAnchored(old, now, by)) ? by : undefined;
}

const offsetOf = (old: Rect, now: Rect): Offset => ({ x: now.x - old.x, y: now.y - old.y });

/** One edge or the middle stayed in both directions, so it only grew or shrank there. */
function isAnchored(old: Rect, now: Rect, by = NOWHERE): boolean {
  const stays = (from: number, length: number, to: number, newLength: number) =>
    from === to ||
    from + length === to + newLength ||
    (length !== newLength && Math.abs(from * 2 + length - (to * 2 + newLength)) <= 2);
  return (
    stays(old.x + by.x, old.width, now.x, now.width) &&
    stays(old.y + by.y, old.height, now.y, now.height)
  );
}

// ---- Words for people

const boxOf = ({ picture, frame }: PsdNode): Rect => {
  const { x, y, width, height } = picture ?? frame;
  return { x, y, width, height };
};
const sizeOf = ({ width, height }: Pick<Rect, 'width' | 'height'>) => `${width} × ${height}`;
const pointOf = ({ x, y }: Offset) => `x ${x}, y ${y}`;
const placeOf = (node: PsdNode) => {
  const box = boxOf(node);
  return box.width && box.height ? `${sizeOf(box)} at ${pointOf(box)}` : '';
};

function quoted(text: string): string {
  const words = [...text.replace(/\s+/g, ' ').trim()];
  return `“${words.length > LONGEST_TEXT ? `${words.slice(0, LONGEST_TEXT).join('')}…` : words.join('')}”`;
}
