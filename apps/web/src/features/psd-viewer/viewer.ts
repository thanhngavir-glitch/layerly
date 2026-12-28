import { Camera, Signal } from '@design-studio/editor-engine';
import {
  intersectRect,
  unionRect,
  walkNodes,
  type Place,
  type PsdManifest,
  type PsdNode,
  type PsdPicture,
  type Rect,
} from '@design-studio/psd-io';
import { shownFrame } from '@design-studio/psd-render';
import { Arrangement, type Selection } from './arrangement.js';
import { hasPixels, masksOf, picturesWithin, type Covering } from './coverage.js';
import { contains, hitTest, picturesAt, type Point } from './hit-test.js';
import { PictureStore, type LoadProgress } from './picture-store.js';
import { StagePainter, type Checker, type DrawSlot, type StageView } from './stage-painter.js';
import { treeRows } from './tree-rows.js';

export type Tool = 'select' | 'hand' | 'comment';
export type { LoadProgress, Selection };
/** Something that moves between the layers. */
export type StageGuest = {
  /** The places between the layers where it is. */
  readonly slots: ReadonlySet<string>;
  /** Goes on to this moment, and returns whether it goes on moving. */
  goTo(now: number, view: Rect): boolean;
  readonly drawSlot: DrawSlot;
};

const NOTHING: Selection = { ids: new Set() };
/** Layers that are switched off are only loaded ahead while there is memory for them. */
const MOST_AHEAD_BYTES = 600 * 1024 * 1024;
/** While pictures are coming in, putting everything together for each of them would be too much. */
const RECOMPOSE_MS = 120;
const VIEW_MARGIN = 48;

const picturesOf = (node: PsdNode): PsdPicture[] =>
  [node.picture, node.shape, node.mask?.picture].filter((picture) => picture !== undefined);

/**
 * An open file: what is shown, selected, moved and switched off, and where one looks. Nothing of
 * it is saved. It draws outside of React.
 */
export class PsdViewer {
  readonly camera = new Camera();
  readonly selection = new Signal<Selection>(NOTHING);
  readonly area = new Signal<Rect | undefined>(undefined);
  /** The layer the pointer is over in the list. */
  readonly hovered = new Signal<number | undefined>(undefined);
  readonly arrangement: Arrangement;
  readonly expanded = new Signal<ReadonlySet<number>>(new Set());
  /** Before that, the page shows the preview that Photoshop stored in the file. */
  readonly showsLayers = new Signal(false);
  readonly pictures: PictureStore;
  readonly bounds: Rect;

  private painter?: StagePainter;
  private view: StageView = { width: 0, height: 0, pixelRatio: 1 };
  private canvas?: HTMLCanvasElement;
  private frame?: number;
  private composedAt = 0;
  private composeTimer?: ReturnType<typeof setTimeout>;
  private isStale = true;
  private hasLayers = false;
  private guest?: StageGuest;
  private isFitted = false;
  private readonly probe = document.createElement('canvas').getContext('2d', {
    willReadFrequently: true,
  })!;
  private readonly stops: (() => void)[];

  constructor(
    readonly manifest: PsdManifest,
    readonly urlOf: (hash: string) => string,
    readonly tool = new Signal<Tool>('select'),
  ) {
    const all: PsdPicture[] = [];
    for (const { node } of walkNodes(manifest.children)) all.push(...picturesOf(node));
    this.arrangement = new Arrangement(manifest.children, this.selection);
    this.bounds = { x: 0, y: 0, width: manifest.width, height: manifest.height };
    this.probe.canvas.width = this.probe.canvas.height = 1;
    this.pictures = new PictureStore(urlOf, all, (hash) => this.onPicture(hash));
    // One group around everything would only be in the way.
    const [only] = manifest.children;
    if (manifest.children.length === 1 && only?.children) this.expanded.publish(new Set([only.id]));
    const onChange = () => {
      this.isStale = true;
      this.orderPictures();
      this.schedule();
    };
    this.stops = [
      this.camera.subscribe(() => {
        this.orderPictures();
        this.schedule();
      }),
      // Undoing a step selects layers again, and then an area is not selected any more.
      this.selection.subscribe(() => {
        if (this.selection.value.ids.size > 0) this.area.publish(undefined);
      }),
      this.arrangement.changes.subscribe(onChange),
      this.arrangement.nodes.subscribe(onChange),
    ];
    this.orderPictures();
  }

  /** The layers as they are arranged now. */
  get nodes(): readonly PsdNode[] {
    return this.arrangement.nodes.value;
  }

  readonly isVisible = (node: PsdNode): boolean => this.arrangement.isVisible(node);

  node(id: number): PsdNode | undefined {
    return this.arrangement.find(id)?.node;
  }

  parentsOf(id: number): readonly PsdNode[] {
    return this.arrangement.find(id)?.parents ?? [];
  }

  // ---- Drawing

  attach(ck: any, canvas: HTMLCanvasElement, checker: Checker): void {
    this.canvas = canvas;
    this.painter = new StagePainter(
      ck,
      canvas,
      this.manifest,
      (hash) => this.pictures.bitmap(hash),
      checker,
      () => {
        this.isStale = true;
        this.schedule();
      },
    );
    this.isStale = true;
    this.schedule();
  }

  detach(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    clearTimeout(this.composeTimer);
    this.frame = this.composeTimer = undefined;
    this.painter?.dispose();
    this.painter = undefined;
    this.hasLayers = false;
    this.showsLayers.publish(false);
  }

  dispose(): void {
    this.detach();
    this.stops.forEach((stop) => stop());
    this.pictures.dispose();
  }

  resize(view: StageView): void {
    const { width, height } = this.view;
    this.view = view;
    if (view.width === 0 || view.height === 0) return;
    if (!this.isFitted) {
      this.isFitted = true;
      this.fit();
    } else if (width !== view.width || height !== view.height) this.orderPictures();
    this.schedule();
  }

  readonly schedule = (): void => {
    if (!this.painter) return;
    this.frame ??= requestAnimationFrame((now) => {
      this.frame = undefined;
      this.paint(now);
    });
  };

  /** Lets something be drawn between the layers. */
  invite(guest: StageGuest | undefined): void {
    this.guest = guest;
    this.recompose();
  }

  /** The layers have to be cut in another way. */
  readonly recompose = (): void => {
    this.isStale = true;
    this.schedule();
  };

  private onPicture(hash: string): void {
    const isShown = [...this.shownNodes()].some((node) =>
      picturesOf(node).some((picture) => picture.hash === hash),
    );
    if (!isShown) return;
    this.isStale = true;
    if (!this.hasLayers) {
      // Until everything in view is there, the preview of the whole file is the better picture.
      if (this.isViewLoaded()) this.schedule();
      return;
    }
    const wait = Math.max(0, this.composedAt + RECOMPOSE_MS - performance.now());
    this.composeTimer ??= setTimeout(() => {
      this.composeTimer = undefined;
      this.schedule();
    }, wait);
  }

  private paint(now: number): void {
    const { painter, canvas, guest } = this;
    if (!painter || !canvas) return;
    if (this.isStale && (this.hasLayers || this.isViewLoaded())) {
      painter.compose(this.nodes, this.isVisible, guest?.slots);
      this.isStale = false;
      this.hasLayers = true;
      this.composedAt = performance.now();
      canvas.dataset.composed = String(Number(canvas.dataset.composed ?? 0) + 1);
    }
    const isMoving = this.hasLayers && guest?.goTo(now, this.viewRect());
    this.showsLayers.publish(painter.paint(this.camera.value, this.view, guest?.drawSlot));
    // The browser stops asking for pictures while nobody can see the page.
    if (isMoving) this.schedule();
  }

  // ---- Loading

  private viewRect(): Rect {
    const { x, y, zoom } = this.camera.value;
    return { x, y, width: this.view.width / zoom, height: this.view.height / zoom };
  }

  /** Everything that is switched on, with what is hidden in groups left out. */
  private *shownNodes(nodes: readonly PsdNode[] = this.nodes): Generator<PsdNode> {
    for (const node of nodes) {
      if (!this.isVisible(node)) continue;
      yield node;
      if (node.children) yield* this.shownNodes(node.children);
    }
  }

  private isViewLoaded(): boolean {
    const view = this.viewRect();
    for (const node of this.shownNodes())
      for (const picture of picturesOf(node))
        if (intersectRect(picture, view) && !this.pictures.isSettled(picture.hash)) return false;
    return true;
  }

  /** First what is in view, then the rest that is switched on, then what could be switched on. */
  private orderPictures(): void {
    const { loaded, total, failed } = this.pictures.value;
    if (loaded + failed >= total) return;
    const view = this.viewRect();
    const first: string[] = [];
    const second: string[] = [];
    const shown = new Set<string>();
    let bytes = 0;
    for (const node of this.shownNodes())
      for (const picture of picturesOf(node)) {
        if (shown.has(picture.hash)) continue;
        shown.add(picture.hash);
        bytes += picture.width * picture.height * 4;
        (intersectRect(picture, view) ? first : second).push(picture.hash);
      }
    const ahead: string[] = [];
    for (const { node } of walkNodes(this.nodes))
      for (const picture of picturesOf(node)) {
        if (shown.has(picture.hash)) continue;
        shown.add(picture.hash);
        bytes += picture.width * picture.height * 4;
        if (bytes <= MOST_AHEAD_BYTES) ahead.push(picture.hash);
      }
    this.pictures.prefer([...first, ...second, ...ahead]);
  }

  // ---- Looking around

  /** So that the keys belong to the document. */
  readonly focus = (): void => this.canvas?.focus({ preventScroll: true });

  private get center(): Point {
    return { x: this.view.width / 2, y: this.view.height / 2 };
  }

  fit(): void {
    this.camera.fit(this.bounds, this.view, VIEW_MARGIN);
  }

  zoomTo(zoom: number): void {
    this.camera.zoomTo(zoom, this.center);
  }

  zoomStep(direction: 1 | -1): void {
    this.camera.step(direction, this.center);
  }

  zoomToSelection(): void {
    const frame = this.selectedFrame();
    if (frame) this.zoomToFrame(frame);
  }

  zoomToFrame(frame: Rect, margin = VIEW_MARGIN, largest = 8): void {
    this.camera.fit(frame, this.view, margin, largest);
  }

  selectedFrame(): Rect | undefined {
    if (this.area.value) return this.area.value;
    let all: Rect | undefined;
    for (const id of this.selection.value.ids) {
      const node = this.node(id);
      all = unionRect(all, node && shownFrame(node, this.isVisible));
    }
    return all;
  }

  // ---- Selecting

  select(ids: Iterable<number>, anchor?: number): void {
    const set = new Set(ids);
    this.area.publish(undefined);
    this.selection.publish({ ids: set, anchor: anchor ?? [...set].at(-1) });
  }

  toggleSelected(id: number): void {
    const ids = new Set(this.selection.value.ids);
    if (!ids.delete(id)) ids.add(id);
    this.select(ids, id);
  }

  clear(): void {
    this.select([]);
  }

  /** Everything in the list between the last pick and this one. */
  selectRange(id: number): void {
    const { anchor } = this.selection.value;
    const rows = treeRows(this.nodes, this.expanded.value, this.isVisible);
    const from = rows.findIndex(({ node }) => node.id === anchor);
    const to = rows.findIndex(({ node }) => node.id === id);
    if (from < 0 || to < 0) return this.select([id]);
    const range = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
    this.select(
      range.map(({ node }) => node.id),
      anchor,
    );
  }

  /** Everything on the top level, which includes what is in the groups. */
  selectAll(): void {
    this.select(this.nodes.map(({ id }) => id));
  }

  selectParent(): void {
    const { anchor, ids } = this.selection.value;
    const parent = this.parentsOf(anchor ?? [...ids][0] ?? -1).at(-1);
    if (parent) this.select([parent.id]);
  }

  /** The front layer with a visible pixel at this place of the document. */
  async layerAt(point: Point): Promise<PsdNode | undefined> {
    if (!contains(this.bounds, point)) return undefined;
    await this.pictures.load(picturesAt(this.nodes, point, this.isVisible));
    return this.loadedLayerAt(point);
  }

  /** The same with the pictures that are there already. */
  loadedLayerAt(point: Point): PsdNode | undefined {
    if (!contains(this.bounds, point)) return undefined;
    return hitTest(this.nodes, point, this.isVisible, this.alphaAt);
  }

  /** Whether a layer has something to see within the area between these corners. */
  async hasPixelsIn(covering: Covering, corners: readonly Point[]): Promise<boolean> {
    const pictures = picturesWithin(covering, corners, this.isVisible);
    if (pictures.length === 0) return false;
    await this.pictures.load([...pictures, ...masksOf(covering)]);
    return hasPixels(pictures, covering, corners, (hash) => this.pictures.bitmap(hash));
  }

  private readonly alphaAt = (picture: PsdPicture, { x, y }: Point): number => {
    const bitmap = this.pictures.bitmap(picture.hash);
    if (!bitmap) return 0;
    const { probe } = this;
    probe.clearRect(0, 0, 1, 1);
    probe.drawImage(bitmap, Math.floor(x) - picture.x, Math.floor(y) - picture.y, 1, 1, 0, 0, 1, 1);
    return probe.getImageData(0, 0, 1, 1).data[3]!;
  };

  /** Selects a part of the document. It is kept to whole pixels inside of the document. */
  setArea(area: Rect): void {
    const left = Math.round(area.x);
    const top = Math.round(area.y);
    const whole = {
      x: left,
      y: top,
      width: Math.round(area.x + area.width) - left,
      height: Math.round(area.y + area.height) - top,
    };
    this.selection.publish(NOTHING);
    this.area.publish(intersectRect(whole, this.bounds));
  }

  // ---- Moving layers and switching them on and off

  /**
   * Starts to move what is under the pointer: what is selected, or else the layer there, which
   * is selected then. Returns whether there is anything that can be moved.
   */
  startMove(point: Point): boolean {
    const { arrangement } = this;
    const { ids } = this.selection.value;
    const movable = arrangement.movable(ids);
    const hit = this.loadedLayerAt(point);
    if (movable.size > 0 && this.isOnSelection(point, movable, hit)) {
      arrangement.startDrag(movable);
      return true;
    }
    if (!hit || arrangement.isLocked(hit.id)) return false;
    this.select([hit.id]);
    arrangement.startDrag(new Set([hit.id]));
    return true;
  }

  /** On one of its pixels, or within its frame with nothing in front of it. */
  private isOnSelection(point: Point, ids: ReadonlySet<number>, hit?: PsdNode): boolean {
    if (hit && [hit, ...this.parentsOf(hit.id)].some(({ id }) => ids.has(id))) return true;
    let frame: Rect | undefined;
    let front = -1;
    let hitAt = -1;
    let index = 0;
    for (const { node, parents } of walkNodes(this.nodes)) {
      if (node.id === hit?.id) hitAt = index;
      if (ids.has(node.id)) frame = unionRect(frame, shownFrame(node, this.isVisible));
      if ([node, ...parents].some(({ id }) => ids.has(id))) front = index;
      index += 1;
    }
    return frame !== undefined && contains(frame, point) && hitAt < front;
  }

  /** Returns false when everything that is selected is locked. */
  nudge(x: number, y: number): boolean {
    const ids = this.arrangement.movable(this.selection.value.ids);
    this.arrangement.move(ids, { x, y }, `nudge ${[...ids].join()}`);
    return ids.size > 0;
  }

  /** Several layers are switched off when any of them is on. */
  toggleVisible(ids: readonly number[]): void {
    const isAnyOn = ids.some((id) => this.isVisible(this.node(id)!));
    this.arrangement.setVisible(ids, !isAnyOn);
  }

  /** Puts layers somewhere else in the list. */
  place(ids: ReadonlySet<number>, place: Place): void {
    this.arrangement.place(ids, place);
    const { parentId } = place;
    if (parentId !== undefined && !this.expanded.value.has(parentId)) this.toggleExpanded(parentId);
  }

  // ---- The list

  toggleExpanded(id: number): void {
    const expanded = new Set(this.expanded.value);
    if (!expanded.delete(id)) expanded.add(id);
    this.expanded.publish(expanded);
  }

  /** Opens the groups around a layer. */
  reveal(id: number): void {
    const parents = this.parentsOf(id).filter((parent) => !this.expanded.value.has(parent.id));
    if (parents.length > 0)
      this.expanded.publish(new Set([...this.expanded.value, ...parents.map((each) => each.id)]));
  }
}
