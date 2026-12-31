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

type Entry = { node: PsdNode; parent?: Entry; path: string; text?: string };
/** The layers of the newer version, each with what it was before. */
type Pairs = Map<Entry, Entry>;
type Offset = { x: number; y: number };

const LONGEST_TEXT = 80;
/** With fewer layers the list itself says it. */
const LARGE_FILE = 20;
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

  const redrawn = new Set<PsdNode>();
  // From the front to the back, like the list of layers.
  for (const now of [...newer].reverse()) {
    const old = pairs.get(now);
    if (!old || !(isSeen(now.node) || isSeen(old.node))) continue;
    for (const [kind, detail] of differences(old, now)) {
      add(kind, now.node, detail, old.node);
      if (kind === 'text' || kind === 'picture') redrawn.add(now.node);
    }
  }
  const all = after.manifest.children.flatMap(leavesOf).filter(isSeen);
  const fresh = all.filter((node) => !olderOf.has(node) || redrawn.has(node));
  if (all.length >= LARGE_FILE && fresh.length >= all.length * 0.75)
    changes.unshift({
      ...{ kind: 'other', layer: 'Most of the file is new' },
      detail: `${fresh.length} of ${all.length} layers`,
    });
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

const entriesOf = ({ manifest, texts }: PsdLayers): Entry[] => {
  const entries = new Map<PsdNode, Entry>();
  for (const { node, parents } of walkNodes(manifest.children))
    entries.set(node, {
      ...{ node, parent: entries.get(parents.at(-1)!) },
      path: [...parents, node].map(({ name }) => name.trim() || 'Unnamed').join(' / '),
      text: node.kind === 'text' ? texts?.[node.id] : undefined,
    });
  return [...entries.values()];
};

// ---- Which layer was which

/**
 * Goes from the certain signs to the weaker ones. Each layer is only taken once. Two layers that
 * have nothing to do with each other are worse than one that is gone and one that is new.
 */
function pairUp(older: readonly Entry[], newer: readonly Entry[]): Pairs {
  const pairs = pairsById(older, newer);
  const taken = new Set(pairs.values());
  const left = {
    older: new Set(older.filter((old) => !taken.has(old))),
    newer: new Set(newer.filter((now) => !pairs.has(now))),
  };
  const placeIn = (entry: Entry) => pointOf(boxOf(entry.node));
  const signs: ((entry: Entry) => string | undefined)[] = [
    (entry) => `${pathKey(entry)} ${pixelsOf(entry)} ${placeIn(entry)}`,
    (entry) => `${pathKey(entry)} ${pixelsOf(entry)}`,
    (entry) => `${pathKey(entry)} ${placeIn(entry)}`,
    pathKey,
    groupOfText,
    (entry) => pixelsOf(entry) && `${pixelsOf(entry)} ${placeIn(entry)}`,
    (entry) => entry.text && `${entry.text} ${placeIn(entry)}`,
    (entry) => pixelsOf(entry) && `${entry.node.name} ${pixelsOf(entry)}`,
    pixelsOf,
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
      const found = waiting.get(keyOf(now) ?? '') ?? [];
      const pick = sign === pathKey ? likeliest : sign === groupOfText ? sameLine : undefined;
      const index = pick ? pick(found, now) : 0;
      const [old] = index < 0 ? [] : found.splice(index, 1);
      if (!old) continue;
      pairs.set(now, old);
      left.newer.delete(now);
      left.older.delete(old);
    }
  }
  separate(newer, pairs);
  return pairs;
}

/** The names that Photoshop gives by itself are the same for layers that have nothing in common. */
const AUTOMATIC =
  /^(layer|group|shape|rectangle|rounded rectangle|ellipse|polygon|line)( \d+)?( copy( \d+)?)*$/i;

/** Which of these layers with the same path became this one, when nothing else is the same. */
function likeliest(found: readonly Entry[], now: Entry): number {
  if (isGroup(now)) return 0;
  const isText = now.node.kind === 'text';
  const there = found.findIndex(({ node }) => isAboutThere(boxOf(node), boxOf(now.node), isText));
  if (there >= 0) return there;
  const isOnly = found.length === 1 && found[0]!.node.kind === now.node.kind;
  return isOnly && !AUTOMATIC.test(now.node.name.trim()) ? 0 : -1;
}

/** Which of these texts in the same group got other words. It must not have moved as well. */
const sameLine = (found: readonly Entry[], now: Entry): number =>
  found.findIndex(({ node }) => {
    const [old, is] = [boxOf(node), boxOf(now.node)];
    return isAboutThere(old, is, true) && isAnchored(old, is);
  });

const isGroup = ({ node }: Entry) => node.children !== undefined;
/** Programs write accents and capitals in their own way. */
const pathKey = ({ path }: Entry) => path.normalize('NFC').toLowerCase();
/** Photoshop names a text after its words, so new words leave nothing but its place. */
const groupOfText = ({ node, parent }: Entry) =>
  node.kind === 'text' ? `text in ${parent ? pathKey(parent) : ''}` : undefined;
const pixelsOf = ({ node }: Entry) => node.picture?.hash;

/**
 * Tools that write a file from the start give the numbers to other layers, so a number only counts
 * when something else agrees. When most of them do not, none of them says anything.
 */
function pairsById(older: readonly Entry[], newer: readonly Entry[]): Pairs {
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
  const pairs: Pairs = new Map();
  let count = 0;
  for (const [id, now] of unique(newer)) {
    const old = before.get(id);
    if (!now || !old || isGroup(now) !== isGroup(old)) continue;
    count += 1;
    if (isSameLayer(old, now, pairs)) pairs.set(now, old);
  }
  return pairs.size * 2 >= count ? pairs : new Map();
}

function isSameLayer(old: Entry, now: Entry, pairs: Pairs): boolean {
  const [was, is] = [old.node, now.node];
  if (was.name === is.name) return true;
  if (was.children && is.children) return isMadeOfTheSame(was, is);
  if (was.kind !== is.kind) return false;
  if (was.source !== undefined && was.source === is.source) return true;
  if (pixelsOf(old) !== undefined && pixelsOf(old) === pixelsOf(now)) return true;
  if (old.text !== undefined && old.text === now.text) return true;
  const isInside = now.parent ? pairs.get(now.parent) === old.parent : !old.parent;
  return isInside && isAboutThere(boxOf(was), boxOf(is), was.kind === 'text');
}
/** Whether a group that has another name now still has at least half of its layers. */
function isMadeOfTheSame(old: PsdNode, now: PsdNode): boolean {
  const signsOf = ({ photoshopId, name, source, picture }: PsdNode) =>
    [`${photoshopId} ${name}`, source, picture?.hash].filter((sign) => sign !== undefined);
  const [was, is] = [leavesOf(old), leavesOf(now)];
  const known = new Set(was.flatMap(signsOf));
  const shared = is.filter((leaf) => signsOf(leaf).some((sign) => known.has(sign)));
  return shared.length > 0 && shared.length * 2 >= Math.min(was.length, is.length);
}

/** Words may grow to one side. Anything else keeps about the same size. */
function isAboutThere(old: Rect, now: Rect, isText = false): boolean {
  const within = (from: number, length: number, to: number, newLength: number) =>
    Math.min(from + length, to + newLength) - Math.max(from, to);
  const [width, height] = [
    within(old.x, old.width, now.x, now.width),
    within(old.y, old.height, now.y, now.height),
  ];
  const [one, other] = [old.width * old.height, now.width * now.height];
  const area = isText ? Math.min(one, other) : Math.max(one, other);
  return width > 0 && height > 0 && width * height * 2 >= area;
}

/**
 * A few layers that look alike do not make one popup of two. Without this, everything else in a
 * new group would be listed on its own.
 */
function separate(newer: readonly Entry[], pairs: Pairs): void {
  const entryOf = new Map(newer.map((entry) => [entry.node, entry]));
  const oldOf = (node: PsdNode) => pairs.get(entryOf.get(node)!)?.node;
  for (const now of newer) {
    if (!isGroup(now)) continue;
    const old = pairs.get(now);
    const leaves = leavesOf(now.node).filter(isSeen);
    if (old) {
      const before = new Set(leavesOf(old.node).filter(isSeen));
      const kept = leaves.filter((leaf) => before.has(oldOf(leaf)!)).length;
      if (kept * 4 >= Math.min(leaves.length, before.size)) continue;
      pairs.delete(now);
    }
    const known = leaves.filter(oldOf);
    if (known.length * 2 >= leaves.length) continue;
    for (const { node } of walkNodes(now.node.children!))
      if (!isUntouched(oldOf(node), node)) pairs.delete(entryOf.get(node)!);
  }
}

const isUntouched = (old: PsdNode | undefined, now: PsdNode) =>
  old?.picture !== undefined &&
  old.picture.hash === now.picture?.hash &&
  pointOf(old.picture) === pointOf(now.picture);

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
