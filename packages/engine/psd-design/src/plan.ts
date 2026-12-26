import type { NodeProperties, NodeType } from '@design-studio/document';
import type { Matrix } from '@design-studio/geometry';
import type { Baseline, PsdEntry, PsdLimits } from './baseline.js';
import { changeFrom, describeChange, matrixIn, pictureMatrix, type Change } from './geometry.js';
import type { DesignReader } from './node-memory.js';
import type { Notice, Refusal } from './notices.js';
import { LayerLists, stayingItems, type Ref } from './order.js';
import { compact, differences, isSame, lookOf, ONLY_IN_DESIGN } from './properties.js';

type Spot = { parent: Ref | null; above: Ref | null };
/** What has to be done to the PSD, in this order. */
export type PsdStep =
  | ({ type: 'add'; node: string; name: string; as: 'text' | 'picture' } & Spot)
  | ({ type: 'group'; node: string; name: string } & Spot)
  /**
   * A true copy of a layer of the PSD, with those that are cut to it when `withClipped` is set.
   * `copyRef` names the new ones from then on.
   */
  | ({ type: 'copy'; node: string; source: number; withClipped: boolean } & Spot)
  | ({ type: 'place'; id: number } & Spot)
  | { type: 'rename'; id: Ref; name: string }
  | { type: 'show'; id: Ref; visible: boolean }
  | { type: 'opacity'; id: Ref; opacity: number }
  | { type: 'lock'; id: Ref; locked: boolean }
  | { type: 'text'; id: Ref; text: string }
  | { type: 'move'; id: Ref; dx: number; dy: number }
  | { type: 'transform'; id: Ref; matrix: Matrix }
  | { type: 'delete'; id: number };

type Node = { id: string; type: NodeType; parentId: string | null; properties: NodeProperties };

/** A layer of the design file and what becomes of it. */
export type PlannedLayer = {
  node: string;
  parent: Ref | null;
  /** The layers of the PSD it stands for afterwards. */
  refs: Ref[];
  how: 'keep' | 'copy' | 'group' | 'text' | 'picture';
  /** What it was before, or what it is a copy of. */
  entry?: PsdEntry;
  /** What happened to it since then. */
  change?: Matrix;
};

export type Plan = {
  steps: PsdStep[];
  layers: PlannedLayer[];
  notices: Notice[];
  refusals: Refusal[];
  /** How many layers are different from the PSD. */
  changes: number;
};

/** What a person did that a PSD has a setting or a place of its own for. */
const TRACKED: ReadonlySet<string> = new Set([
  ...['name', 'visible', 'locked', 'opacity', 'bounds', 'transform', 'psdLayer'],
]);
/** What the frame can be without any difference for the PSD. */
const FREE_FOR_FRAME: ReadonlySet<string> = new Set([
  ...['name', 'visible', 'locked', 'bounds', 'transform'],
]);
const BACKGROUND_WEIGHT = 1e9;

export const copyRef = (node: string, id: number): string => `${node}#${id}`;

/**
 * Finds out what has to be done to the PSD so that it is like the design file again. Every
 * difference ends as a step, as a notice about what is lost, or as a refusal. Browsers use it to
 * tell what is not saved yet, and the server to save.
 */
export function planSave(store: DesignReader, baseline: Baseline): Plan {
  return new Planner(store, baseline).run();
}

/** How many layers are next to the frame of the PSD, where they are only part of the design file. */
export function countOutside(store: DesignReader, { frame }: Baseline): number {
  const inside = store.getChildren().flatMap((page) => store.getChildren(page));
  return inside.filter((id) => id !== frame).length;
}

/** Whether nothing was done to the design since it was the same as the PSD. */
export const isUnchanged = ({ changes }: Plan): boolean => changes === 0;

class Planner {
  private readonly structure: PsdStep[] = [];
  private readonly settings: PsdStep[] = [];
  private readonly texts: PsdStep[] = [];
  private readonly places: PsdStep[] = [];
  private readonly deletes: PsdStep[] = [];
  private readonly layers: PlannedLayer[] = [];
  private readonly notices: Notice[] = [];
  private readonly refusals: Refusal[] = [];
  private readonly changed = new Set<string>();
  private readonly inside = new Set<string>();
  private readonly byNode = new Map<string, PsdEntry>();
  /** Which layer of the design file stands for each entry now. */
  private readonly keepers = new Map<PsdEntry, string>();
  private readonly lists: LayerLists;
  /** Groups of the PSD that got or lost a layer. */
  private readonly disturbed = new Set<Ref | null>();
  /** Layers of the PSD that something was refused about, so nothing else has to be said. */
  private readonly refused = new Set<PsdEntry>();
  /** What happens to the place of each layer that was in the PSD before. */
  private readonly moves = new Map<PsdEntry, Change>();

  constructor(
    private readonly store: DesignReader,
    private readonly baseline: Baseline,
  ) {
    for (const entry of baseline.entries) this.byNode.set(entry.node, entry);
    this.lists = new LayerLists(baseline.siblings);
  }

  run(): Plan {
    const { store, baseline } = this;
    const frame = store.getNode(baseline.frame, false);
    if (!frame) {
      this.refuse('The frame with the PSD was deleted. Undo that, or take the PSD again.');
      return this.finish();
    }
    this.checkFrame(frame);
    if (baseline.problem) {
      if (lookOf(store, baseline.frame, true) !== baseline.look) this.refuse(baseline.problem);
      return this.finish();
    }
    this.findKeepers();
    this.visitChildren(baseline.frame, null);
    this.movePlaces();
    this.deleteRest();
    return this.finish();
  }

  private finish(): Plan {
    const { structure, settings, texts, places, deletes } = this;
    return {
      steps: [...structure, ...settings, ...texts, ...places, ...deletes],
      layers: this.layers,
      notices: this.notices,
      refusals: this.refusals,
      changes: this.changed.size,
    };
  }

  private refuse(text: string, node?: { id: string; name: string }): void {
    this.changed.add(node?.id ?? this.baseline.frame);
    this.refusals.push({ ...(node && { layer: node.name }), text });
  }

  private checkFrame({ properties }: Node): void {
    const { size, frameProperties, frame, problem } = this.baseline;
    const { width, height } = properties.bounds;
    if (Math.abs(width - size.width) > 0.01 || Math.abs(height - size.height) > 0.01)
      this.refuse(
        `The size of the PSD cannot be changed here. Make the frame ${size.width} × ${size.height} again.`,
      );
    const isDifferent = differences(properties, frameProperties).some(
      (key) => !FREE_FOR_FRAME.has(key) && !ONLY_IN_DESIGN.has(key),
    );
    if (!isDifferent || problem) return;
    this.changed.add(frame);
    this.notices.push({ kind: 'frame', layer: properties.name });
  }

  /** Something that was cut out and pasted again is a new layer that takes the place of the old. */
  private findKeepers(): void {
    const { store, baseline } = this;
    const visit = (id: string) => {
      for (const child of store.getChildren(id)) {
        this.inside.add(child);
        visit(child);
      }
    };
    visit(baseline.frame);
    for (const entry of baseline.entries)
      if (this.inside.has(entry.node)) this.keepers.set(entry, entry.node);
    for (const id of this.inside) {
      const link = store.getProperty<NodeProperties['psdLayer']>(id, 'psdLayer');
      if (!link || this.byNode.has(id)) continue;
      const lost = baseline.entries.find(
        (entry) =>
          entry.link === link.id &&
          !this.keepers.has(entry) &&
          !store.getNode(entry.node, false) &&
          entry.moved[link.from] !== undefined,
      );
      if (lost) this.keepers.set(lost, id);
    }
    this.byNode.clear();
    for (const [entry, id] of this.keepers) this.byNode.set(id, entry);
  }

  // ---- Order

  private visitChildren(nodeId: string, parent: Ref | null): void {
    const items = this.store.getChildren(nodeId).flatMap((id) => {
      const item = this.describe(id, parent);
      return item ? [item] : [];
    });
    const { lists, baseline } = this;
    /** Where a layer was, or the one that it replaces. */
    const placeOf = ({ node }: PlannedLayer) => {
      const before = this.byNode.get(node);
      const isHere = before?.parent === parent && before.members.length > 0;
      return isHere ? baseline.entries.indexOf(before) : -1;
    };
    const known = items.filter((item) => placeOf(item) >= 0);
    const staying = stayingItems(
      known.map(placeOf),
      known.map(({ entry }) => (entry && entry.id === baseline.background ? BACKGROUND_WEIGHT : 1)),
    );
    const stays = new Set(known.filter((_, index) => staying.has(index)));
    let below: PlannedLayer | undefined;
    for (const item of items) {
      // What has nothing to see is not in the PSD.
      if (item.refs.length === 0) continue;
      const { members } = this.byNode.get(item.node) ?? { members: [] };
      if (!stays.has(item)) this.put(item, below ? lists.topOf(parent, below.refs) : null);
      else if (item.how !== 'keep') this.put(item, lists.topOf(parent, members));
      below = item;
    }
    this.checkOrder(
      items.filter(({ refs }) => refs.length > 0),
      stays,
      parent,
    );
    for (const item of items) {
      this.layers.push(item);
      this.compare(item);
      if (item.entry?.kind === 'group' || item.how === 'group')
        this.visitChildren(item.node, item.refs[0]!);
    }
  }

  /** What a layer of the design file is in the PSD. Nothing for what does not belong there. */
  private describe(id: string, parent: Ref | null): PlannedLayer | undefined {
    const { store } = this;
    const node = store.getNode(id, false)!;
    const { type, properties } = node;
    const named = { id, name: properties.name };
    const entry = this.byNode.get(id);
    if (entry && !this.needsNewLayer(entry, node))
      return { node: id, parent, refs: entry.members, how: 'keep', entry };
    if (type === 'GROUP') {
      if (this.hasOtherLook(properties, {}))
        this.refuse('Effects on a new group cannot be saved. Put them on its layers.', named);
      return { node: id, parent, refs: [id], how: 'group' };
    }
    const stray = this.entriesWithin(id);
    if (stray.length > 0) {
      const text = `It was put into “${properties.name}”, which a PSD cannot have. Take it out again.`;
      for (const each of stray) {
        this.refuse(text, { id: each.node, name: this.nameOf(each.node) });
        this.refused.add(each);
      }
      return undefined;
    }
    const source = entry ? undefined : this.sourceOf(node);
    if (source) {
      const refs = source.members.map((member) => copyRef(id, member));
      return { node: id, parent, refs, how: 'copy', entry: source };
    }
    if (type === 'TEXT' && !properties.characters.trim()) return undefined;
    const { width, height } = properties.bounds;
    if (type === 'SLICE' || (width === 0 && height === 0)) return undefined;
    if (type !== 'TEXT') {
      if (!isPlainPicture(node) && (!entry || entry.drawn))
        this.notices.push({ kind: 'picture', layer: properties.name });
      return { node: id, parent, refs: [id], how: 'picture' };
    }
    const reason = whyNoText(properties);
    if (reason) this.notices.push({ kind: 'text-picture', layer: properties.name, reason });
    return { node: id, parent, refs: [id], how: reason ? 'picture' : 'text' };
  }

  /** Whether the layer in the PSD has to be replaced by another one. */
  private needsNewLayer(entry: PsdEntry, node: Node): boolean {
    const { kind, layerKind, drawn } = entry;
    const { id, properties } = node;
    if (drawn) {
      const now = matrixIn(this.store, this.baseline.frame, id);
      return lookOf(this.store, id) !== drawn.look || !isOnlyMoved(drawn.matrix, now);
    }
    const expected = entry.properties;
    const isType = node.type === entry.type;
    if (isType && !this.hasOtherLook(properties, expected)) return false;
    const named = { id, name: properties.name };
    const isSingle = kind === 'layer' && layerKind !== 'text' && !this.lists.isClipped(entry.id);
    if (!isSingle) {
      this.refuse('Its new look cannot be saved into the PSD. Undo that change.', named);
      return false;
    }
    this.notices.push({ kind: 'flattened', layer: properties.name });
    return true;
  }

  private hasOtherLook(now: NodeProperties, before: Partial<NodeProperties>): boolean {
    return differences(now, before).some((key) => {
      if (TRACKED.has(key) || ONLY_IN_DESIGN.has(key)) return false;
      // A text that says something else has another picture, which was drawn for it.
      const isRedrawn = key === 'fills' && !isSame(now.psdLayer, before.psdLayer);
      return !(isRedrawn && isPlainFill(now.fills));
    });
  }

  private entriesWithin(id: string): PsdEntry[] {
    return this.store.getChildren(id).flatMap((child) => {
      const entry = this.byNode.get(child);
      return [...(entry ? [entry] : []), ...this.entriesWithin(child)];
    });
  }

  private nameOf(id: string): string {
    return this.store.getProperty<string>(id, 'name') ?? 'Untitled';
  }

  /** The layer of the PSD that this one is an unchanged copy of. */
  private sourceOf({ type, properties }: Node): PsdEntry | undefined {
    const { psdLayer: link } = properties;
    if (!link) return undefined;
    return this.baseline.entries.find(
      (entry) =>
        entry.link === link.id &&
        entry.moved[link.from] !== undefined &&
        entry.type === type &&
        entry.id !== this.baseline.background &&
        !this.hasOtherLook(properties, entry.properties),
    );
  }

  private put(item: PlannedLayer, above: Ref | null): void {
    const { lists, structure } = this;
    const { node, parent, refs, how, entry } = item;
    const name = this.nameOf(node);
    const isOnBackground = lists.in(parent)[0] === this.baseline.background && parent === null;
    if (above === null && isOnBackground && this.baseline.background !== undefined)
      this.refuse('Nothing can be below the background of a PSD. Move it up.', { id: node, name });
    this.changed.add(node);
    this.disturbed.add(parent);
    if (how === 'keep') {
      if (entry!.id === this.baseline.background)
        this.refuse('The background of a PSD always stays at the back.', { id: node, name });
      this.disturbed.add(entry!.parent);
      let last = above;
      for (const id of entry!.members) {
        if (lists.isClipped(id) && entry!.members[0] !== id) continue;
        structure.push({ type: 'place', id, parent, above: last });
        lists.insert(parent, last, lists.take(id));
        last = lists.topOf(parent, [id]);
      }
      return;
    }
    if (how === 'copy') {
      let last = above;
      const isAlong = (index: number) => index > 0 && lists.isClipped(entry!.members[index]!);
      entry!.members.forEach((source, index) => {
        const withClipped = !isAlong(index) && isAlong(index + 1);
        if (!isAlong(index))
          structure.push({ type: 'copy', node, source, withClipped, parent, above: last });
        lists.insert(parent, last, [refs[index]!], isAlong(index));
        last = refs[index]!;
      });
      return;
    }
    if (how === 'group') structure.push({ type: 'group', node, name, parent, above });
    else structure.push({ type: 'add', node, name, as: how, parent, above });
    lists.insert(parent, above, refs);
  }

  /** Layers that blend with each other are one picture here, with others between them in the PSD. */
  private checkOrder(
    items: readonly PlannedLayer[],
    stays: ReadonlySet<PlannedLayer>,
    parent: Ref | null,
  ): void {
    items.forEach((item, at) => {
      if (stays.has(item)) return;
      const isRight = items.every((other, index) => {
        if (
          index === at ||
          other.refs.some((ref) => this.lists.isClipped(ref) && other.refs.length === 1)
        )
          return true;
        return index < at
          ? this.lists.isBelow(parent, other.refs, item.refs)
          : this.lists.isBelow(parent, item.refs, other.refs);
      });
      if (isRight) return;
      const named = { id: item.node, name: this.nameOf(item.node) };
      this.refuse('It cannot be there, because layers around it are mixed with each other.', named);
    });
  }

  // ---- Settings of one layer

  private compare(item: PlannedLayer): void {
    const { node: id, how, entry, refs } = item;
    const { properties } = this.store.getNode(id, false)!;
    const { name, visible, locked, opacity } = properties;
    const named = { id, name };
    const set = (step: PsdStep) => {
      this.changed.add(id);
      this.settings.push(step);
    };
    if (refs.length === 0) return;
    if (!entry) {
      const [ref] = refs as [Ref];
      if (!visible) set({ type: 'show', id: ref, visible });
      if (locked) set({ type: 'lock', id: ref, locked });
      if (opacity < 1) set({ type: 'opacity', id: ref, opacity });
      return;
    }
    const isCopy = how === 'copy';
    const refOf = (member: number): Ref => (isCopy ? copyRef(id, member) : member);
    const { limits } = entry;
    const refuseIf = (limit: keyof PsdLimits, what: string) => {
      const reason = limits[limit];
      if (reason) this.refuse(`${what} ${reason}`, named);
      return Boolean(reason);
    };
    const was = entry.properties;
    if (name !== (was.name ?? 'Untitled') && !refuseIf('name', 'It cannot get another name.'))
      set({ type: 'rename', id: refOf(entry.id), name });
    if (visible !== entry.visible) {
      for (const member of entry.shown) set({ type: 'show', id: refOf(member), visible });
      if (visible && refs.length === 1 && this.lists.isClipped(refs[0]!))
        this.notices.push({ kind: 'clipped', layer: name });
    }
    if (locked !== entry.locked && !refuseIf('locked', 'It cannot be unlocked here.'))
      for (const member of entry.members) set({ type: 'lock', id: refOf(member), locked });
    if (opacity !== (was.opacity ?? 1) && !refuseIf('opacity', 'It cannot be made see-through.'))
      set({ type: 'opacity', id: refOf(entry.members[0]!), opacity: entry.opacity * opacity });
    if (entry.kind === 'group') return;
    this.compareTexts(item, named, refOf);
    this.comparePlace(item, properties, named, refOf);
  }

  private compareTexts(
    { entry }: PlannedLayer,
    named: { id: string; name: string },
    refOf: (member: number) => Ref,
  ): void {
    const words = this.store.getProperty<NodeProperties['psdLayer']>(named.id, 'psdLayer')?.texts;
    for (const { id, key, name, text, reason } of entry!.texts) {
      const now = words?.[key] ?? text;
      if (now === text) continue;
      this.changed.add(named.id);
      if (reason) this.refuse(`The words of “${name}” cannot be changed. ${reason}`, named);
      else this.texts.push({ type: 'text', id: refOf(id), text: now });
    }
  }

  private comparePlace(
    item: PlannedLayer,
    { bounds, psdLayer }: NodeProperties,
    named: { id: string; name: string },
    refOf: (member: number) => Ref,
  ): void {
    const entry = item.entry!;
    const now = matrixIn(this.store, this.baseline.frame, item.node);
    let matrix: Matrix;
    let box = { x: 0, y: 0, width: 1, height: 1 };
    if (entry.drawn) matrix = changeFrom(entry.drawn.matrix, now);
    else {
      const before = psdLayer && entry.moved[psdLayer.from];
      if (!before) {
        const text = 'It shows an earlier version of the PSD. Redo your last step, or delete it.';
        return this.refuse(text, named);
      }
      box = psdLayer.box;
      matrix = changeFrom(before, pictureMatrix(now, bounds, box));
    }
    item.change = matrix;
    const change = describeChange(matrix, box);
    if (change.type === 'none') return;
    this.changed.add(item.node);
    const isMove = change.type === 'move';
    const reason = isMove ? entry.limits.move : (entry.limits.size ?? entry.limits.move);
    if (reason) {
      const what = isMove ? 'It cannot be moved.' : 'It can only be moved here.';
      return this.refuse(`${what} ${reason}`, named);
    }
    if (isMove && !change.isExact) this.notices.push({ kind: 'pixels', layer: named.name });
    if (item.how === 'keep') this.moves.set(entry, change);
    else this.pushMoves(entry.members.map(refOf), change);
  }

  private pushMoves(refs: readonly Ref[], change: Change): void {
    for (const id of refs)
      if (change.type === 'move') {
        const { dx, dy } = change;
        if (dx !== 0 || dy !== 0) this.places.push({ type: 'move', id, dx, dy });
      } else if (change.type === 'transform')
        this.places.push({ type: 'transform', id, matrix: change.matrix });
  }

  /**
   * A group moves as a whole when everything in it did, together with layers inside that cannot be
   * seen in the design file.
   */
  private movePlaces(): void {
    const { entries } = this.baseline;
    const childrenOf = (parent: number | null) =>
      entries.filter((entry) => entry.parent === parent);
    const leaves = (entry: PsdEntry): PsdEntry[] =>
      entry.kind === 'group' ? childrenOf(entry.id).flatMap(leaves) : [entry];
    const isDisturbed = (entry: PsdEntry): boolean =>
      entry.kind === 'group' &&
      (this.disturbed.has(entry.id) || childrenOf(entry.id).some(isDisturbed));
    const visit = (parent: number | null) => {
      for (const entry of childrenOf(parent)) {
        if (entry.kind !== 'group') {
          const change = this.moves.get(entry);
          if (change) this.pushMoves(entry.members, change);
          continue;
        }
        const kept = leaves(entry).filter((each) => this.keepers.has(each));
        const [first, ...others] = kept.map((each) => this.moves.get(each));
        const isTogether =
          first?.type === 'move' &&
          !isDisturbed(entry) &&
          others.every(
            (each) => each?.type === 'move' && each.dx === first.dx && each.dy === first.dy,
          );
        if (isTogether) this.pushMoves(entry.members, first);
        else visit(entry.id);
      }
    };
    visit(null);
  }

  private deleteRest(): void {
    const { baseline, store } = this;
    const kept = new Set(this.layers.flatMap(({ how, entry }) => (how === 'keep' ? [entry!] : [])));
    const byId = new Map(baseline.entries.map((entry) => [entry.id, entry]));
    for (const entry of baseline.entries) {
      if (kept.has(entry) || this.refused.has(entry) || entry.members.length === 0) continue;
      const { node, parent, members, properties, leftOut } = entry;
      const name = properties.name ?? 'Untitled';
      if (!this.keepers.has(entry) && store.getNode(node, false)) {
        const text = 'It was moved out of the frame of the PSD. Move it back, or delete it.';
        this.refuse(text, { id: node, name });
        continue;
      }
      this.changed.add(node);
      const around = parent === null ? undefined : byId.get(parent);
      if (around && !kept.has(around)) continue;
      if (baseline.hasComps) {
        const text = 'It cannot be deleted, because the PSD has layer comps. Hide it instead.';
        this.refuse(text, { id: node, name });
        continue;
      }
      if (leftOut > 0) this.notices.push({ kind: 'left-out', layer: name });
      for (const id of members) this.deletes.push({ type: 'delete', id });
    }
  }
}

/** Whether the second matrix does the same as the first, only somewhere else. */
const isOnlyMoved = (before: Matrix, now: Matrix): boolean =>
  before.slice(0, 4).every((value, index) => Math.abs(value - now[index]!) < 1e-6);

const isPlainFill = (fills: NodeProperties['fills']): boolean => {
  const [fill] = fills;
  return (
    fills.length === 1 &&
    fill!.type === 'IMAGE' &&
    fill!.visible &&
    fill!.opacity === 1 &&
    fill!.blendMode === 'NORMAL' &&
    (fill!.scaleMode ?? 'FILL') === 'FILL'
  );
};

/** A picture somebody put there is one in the PSD too, so there is nothing to tell about it. */
function isPlainPicture({ type, properties }: Node): boolean {
  const others = Object.keys(compact(properties)).filter(
    (key) => key !== 'fills' && !TRACKED.has(key) && !ONLY_IN_DESIGN.has(key),
  );
  return type === 'RECTANGLE' && isPlainFill(properties.fills) && others.length === 0;
}

/** Why a text cannot stay one in Photoshop. */
function whyNoText({ fills, strokes, effects, styledRanges, textStyle }: NodeProperties) {
  const paints = [
    fills,
    ...styledRanges.flatMap(({ style }) => (style.fills ? [style.fills] : [])),
  ];
  const isPlain = (paint: NodeProperties['fills']) =>
    paint.filter(({ visible }) => visible).length === 1 &&
    paint.every(
      ({ type, visible, blendMode }) => !visible || (type === 'SOLID' && blendMode === 'NORMAL'),
    );
  if (!paints.every(isPlain)) return 'It is not filled with one plain color.';
  if (strokes.length > 0) return 'It has a stroke.';
  if (effects.length > 0) return 'It has effects.';
  if (textStyle.textDecoration !== 'NONE') return 'It is underlined or crossed out.';
  return undefined;
}
