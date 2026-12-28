import { Signal } from '@design-studio/editor-engine';
import {
  isSameArrangement,
  moveNodes,
  offsetBetween,
  placeNodes,
  topmost,
  walkNodes,
  type Offset,
  type Place,
  type PsdNode,
} from '@design-studio/psd-io';
import { nextStep, type Undoable } from './step-order.js';

export type Selection = {
  ids: ReadonlySet<number>;
  /** Where a range with Shift starts. */
  anchor?: number;
};
type Found = { node: PsdNode; parents: readonly PsdNode[] };
type State = {
  nodes: readonly PsdNode[];
  changes: ReadonlyMap<number, boolean>;
  selection: Selection;
};

/** A state to go back to, and the number of the step that left it. */
type Step = { state: State; at: number };

/** Pressing an arrow key again within this time belongs to the same step. */
const MERGE_MS = 1000;

/**
 * Where the layers of an open file are now, and which are switched on, with undo and redo. It
 * starts as the file is and is gone with the page. Nodes are never added or removed.
 */
export class Arrangement implements Undoable {
  readonly nodes: Signal<readonly PsdNode[]>;
  /** Only layers that are switched on or off differently than in the file. */
  readonly changes = new Signal<ReadonlyMap<number, boolean>>(new Map());
  /** Whether the place or the order of anything is not that of the file. */
  readonly isMoved = new Signal(false);

  private readonly originals: ReadonlyMap<number, Found>;
  private current: ReadonlyMap<number, Found>;
  onStep?: () => void;
  private undos: Step[] = [];
  private redos: Step[] = [];
  private lastStep?: { key: string; at: number };
  /** What was there when a drag started. */
  private dragged?: { from: State; ids: ReadonlySet<number> };

  constructor(
    private readonly original: readonly PsdNode[],
    private readonly selection: Signal<Selection>,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.nodes = new Signal(original);
    this.originals = this.current = index(original);
  }

  readonly isVisible = (node: PsdNode): boolean => this.changes.value.get(node.id) ?? node.visible;

  find(id: number): Found | undefined {
    return this.current.get(id);
  }

  /** Whether the node, or something inside it, is switched on or off differently. */
  isSwitched(node: PsdNode): boolean {
    const { value } = this.changes;
    if (value.size === 0) return false;
    if (value.has(node.id)) return true;
    return Boolean(node.children?.some((child) => this.isSwitched(child)));
  }

  /** Whether the node on its own looks as it does in the file, wherever it is now. */
  looksOriginal(node: PsdNode): boolean {
    if (!node.children) return true;
    const { node: before } = this.originals.get(node.id)!;
    return !this.isSwitched(node) && offsetBetween([before], [node]) !== undefined;
  }

  /** Those that can be dragged, without what comes along in its group. */
  movable(ids: ReadonlySet<number>): ReadonlySet<number> {
    const all = topmost(this.nodes.value, ids);
    return new Set(all.filter(({ id }) => !this.isLocked(id)).map(({ id }) => id));
  }

  /** Locked in the file, or in a group that is. */
  isLocked(id: number): boolean {
    const found = this.find(id);
    return Boolean(found && [found.node, ...found.parents].some(({ locked }) => locked));
  }

  // ---- Changes that can be taken back

  setVisible(ids: Iterable<number>, isVisible: boolean): void {
    const changes = new Map(this.changes.value);
    let isDifferent = false;
    for (const id of ids) {
      const { node } = this.find(id)!;
      if (this.isVisible(node) === isVisible) continue;
      isDifferent = true;
      if (node.visible === isVisible) changes.delete(id);
      else changes.set(id, isVisible);
    }
    if (isDifferent) this.step({ changes });
  }

  resetVisibility(): void {
    if (this.changes.value.size > 0) this.step({ changes: new Map() });
  }

  /** Steps with the same key that follow each other quickly are taken back together. */
  move(ids: ReadonlySet<number>, by: Offset, key?: string): void {
    this.step({ nodes: moveNodes(this.nodes.value, ids, by) }, key);
  }

  place(ids: ReadonlySet<number>, place: Place): void {
    this.step({ nodes: placeNodes(this.nodes.value, ids, place) });
  }

  resetPlaces(): void {
    if (this.isMoved.value) this.step({ nodes: this.original });
  }

  /** Everything until `endDrag` is one step. */
  startDrag(ids: ReadonlySet<number>): void {
    this.endDrag();
    this.dragged = { from: this.state, ids };
  }

  get isDragging(): boolean {
    return this.dragged !== undefined;
  }

  /** Counts from where the drag started. */
  dragBy(offset: Offset): void {
    if (!this.dragged) return;
    const { from, ids } = this.dragged;
    const whole = { x: Math.round(offset.x), y: Math.round(offset.y) };
    this.show({ ...this.state, nodes: moveNodes(from.nodes, ids, whole) });
  }

  endDrag(): void {
    const { from } = this.dragged ?? {};
    this.dragged = undefined;
    if (from && from.nodes !== this.nodes.value) this.remember(from);
  }

  cancelDrag(): void {
    const { from } = this.dragged ?? {};
    this.dragged = undefined;
    if (from) this.show(from);
  }

  undo(): void {
    this.travel(this.undos, this.redos);
  }

  redo(): void {
    this.travel(this.redos, this.undos);
  }

  get undoAt(): number | undefined {
    return this.undos.at(-1)?.at;
  }

  get redoAt(): number | undefined {
    return this.redos.at(-1)?.at;
  }

  get canUndo(): boolean {
    return this.undoAt !== undefined;
  }

  get canRedo(): boolean {
    return this.redoAt !== undefined;
  }

  dropRedos(): void {
    this.redos = [];
  }

  private get state(): State {
    const [nodes, changes] = [this.nodes.value, this.changes.value];
    return { nodes, changes, selection: this.selection.value };
  }

  private step(next: Partial<State>, key?: string): void {
    if (this.dragged) return;
    const before = this.state;
    const after = { ...before, ...next };
    if (after.nodes === before.nodes && after.changes === before.changes) return;
    const at = this.now();
    const { lastStep } = this;
    if (!lastStep || lastStep.key !== key || at - lastStep.at > MERGE_MS) this.remember(before);
    this.lastStep = key === undefined ? undefined : { key, at };
    this.show(after);
  }

  private remember(state: State): void {
    this.undos.push({ state, at: nextStep() });
    this.redos = [];
    this.lastStep = undefined;
    this.onStep?.();
  }

  private travel(from: Step[], to: Step[]): void {
    const step = this.dragged ? undefined : from.pop();
    if (!step) return;
    to.push({ state: this.state, at: step.at });
    this.lastStep = undefined;
    this.show(step.state);
  }

  private show({ nodes, changes, selection }: State): void {
    if (nodes !== this.nodes.value) {
      this.current = index(nodes);
      this.nodes.publish(nodes);
      this.isMoved.publish(!isSameArrangement(this.original, nodes));
    }
    this.changes.publish(changes);
    this.selection.publish(selection);
  }
}

function index(nodes: readonly PsdNode[]): ReadonlyMap<number, Found> {
  const found = new Map<number, Found>();
  for (const each of walkNodes(nodes)) found.set(each.node.id, each);
  return found;
}
