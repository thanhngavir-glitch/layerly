import { isInsideInstance, splitId, type DocumentStore } from '@design-studio/document';
import {
  applyMatrix,
  containsRect,
  emptyNetwork,
  addVertex,
  invertMatrix,
  newId,
  unionRects,
  type Point,
  type Rect,
  type Size,
} from '@design-studio/geometry';
import type { OverlayItem, SceneDiff, TextShaper } from '@design-studio/renderer-api';
import { SceneGraph, type SceneNode } from '@design-studio/scene';
import { ACTIONS, type AppActionId } from './actions.js';
import { Camera, type CameraState, type WheelInput } from './camera.js';
import { CommandBus, type ClipboardPort } from './commands.js';
import { isLoose, isOpen } from './containers.js';
import {
  DrawGesture,
  LineEndGesture,
  MarqueeGesture,
  MoveGesture,
  networkFromSketch,
  PanGesture,
  parentAt,
  ResizeGesture,
  RotateGesture,
  SketchGesture,
  type Gesture,
  type PointerInput,
} from './gestures.js';
import { isMac, matchesKeys, type KeyboardLayout, type KeyInput } from './keyboard.js';
import { buildOverlay, DEFAULT_PALETTE, frameLabels, type OverlayPalette } from './overlay.js';
import { Presence } from './presence.js';
import { handleAt, selectionFrame, type Handle } from './selection-frame.js';
import { pickTarget, SelectionModel, topmost } from './selection.js';
import { Signal } from './signal.js';
import type { CanvasMode } from './canvas-mode.js';
import { TextEditing, wordAt } from './text-editing.js';
import { toolById, toolLook, type ToolId } from './tools.js';
import { hasPoints, VectorEditing, type VectorTool } from './vector-editing.js';

export type EditorSettings = {
  /** Show where other people's pointers are. */
  showCursors: boolean;
  /** Show the pins of comments, also while no comment is being written. */
  showComments: boolean;
  keyboardLayout: KeyboardLayout;
  /** Zoom with the scroll wheel alone; otherwise it moves the canvas. */
  wheelZooms: boolean;
  invertZoom: boolean;
  /** Go on drawing with the same tool instead of returning to Move. */
  keepTool: boolean;
};
export type ControllerOptions = {
  clipboard?: ClipboardPort;
  settings?: Partial<EditorSettings>;
  mac?: boolean;
};
type LabelledFrame = {
  id: string;
  name: string;
  bounds: Rect;
  isSection: boolean;
  isComponent: boolean;
};

const DRAG_THRESHOLD = 3;
const HIT_TOLERANCE = 4;
/** What is smaller than this on the screen cannot be read. */
const SMALLEST_SEEN = 8;

/**
 * Connects the document, the scene and the user's input. It knows nothing about the browser or
 * React; the app forwards events and reads the signals.
 */
export class EditorController {
  readonly scene: SceneGraph;
  readonly camera = new Camera();
  readonly selection = new SelectionModel();
  readonly presence = new Presence();
  readonly commands: CommandBus;
  readonly tool = new Signal<ToolId>('move');
  /** The tool that stays until another one is chosen, whatever the settings say. */
  readonly lockedTool = new Signal<ToolId | undefined>(undefined);
  /** Set while a layer is being edited from the inside. */
  readonly modes = new Signal<CanvasMode | undefined>(undefined);
  /** Changes whenever the shown document or page does. */
  readonly revision = new Signal(0);
  readonly hover = new Signal<string | null>(null);
  readonly cursor = new Signal('default');
  readonly settings: Signal<EditorSettings>;
  /** What the app does for actions outside the canvas. */
  host: Partial<Record<AppActionId, () => void>> = {};
  /** Opens a layer in a way of its own instead of showing its points. Returns whether it did. */
  openLayer?: (id: string) => boolean;
  /** Whether a layer can only be moved, because of what it stands for elsewhere. */
  isFixed: (id: string) => boolean = () => false;
  /** Called with a place in the world and the layer that is there when the comment tool is used. */
  onComment?: (at: Point, nodeId?: string) => void;
  palette: OverlayPalette = DEFAULT_PALETTE;
  view: Size = { width: 0, height: 0 };
  measureLabel: (text: string) => number = (text) => text.length * 6.5;
  /** The area of a running rubber band selection, in the world. */
  marquee?: Rect;
  /** A line that is being drawn by hand, in the world. */
  sketch?: { points: Point[]; isArea: boolean };

  private active?: { gesture: Gesture; start: Point; isDrag: boolean };
  private pointer?: PointerInput;
  private spaceHeld = false;
  private shaper?: TextShaper;
  private readonly cameras = new Map<string, CameraState>();
  private readonly painters = new Set<() => void>();
  private readonly diffListeners = new Set<(diff: SceneDiff) => void>();
  private readonly cleanups: (() => void)[] = [];
  private labelled?: { revision: number; frames: LabelledFrame[] };
  private readonly mac: boolean;

  constructor(
    readonly store: DocumentStore,
    options: ControllerOptions = {},
  ) {
    this.mac = options.mac ?? isMac();
    this.settings = new Signal<EditorSettings>({
      showCursors: true,
      showComments: true,
      keyboardLayout: 'character',
      wheelZooms: false,
      invertZoom: false,
      keepTool: false,
      ...options.settings,
    });
    this.scene = new SceneGraph(store);
    this.commands = new CommandBus(
      store,
      () => this.selection.value,
      ({ nodeIds, anchor }) => this.restoreSelection(nodeIds, anchor),
      this.scene,
      () => this.refresh(),
      options.clipboard,
    );
    const invalidate = () => this.invalidate();
    this.cleanups.push(
      store.onChange(invalidate),
      this.camera.subscribe(() => {
        this.invalidate();
        this.updateHover();
      }),
      this.selection.subscribe(() => {
        if (this.mode && !this.selection.has(this.mode.nodeId)) this.endMode();
        store.setSelection(store.peerId, { nodeIds: [...this.selection.value.nodeIds] });
        this.presence.update({ selection: [...this.selection.value.nodeIds] });
        this.invalidate();
      }),
      this.hover.subscribe(invalidate),
      this.settings.subscribe(invalidate),
      this.presence.peers.subscribe(invalidate),
      this.tool.subscribe(() => this.updateHover()),
    );
    this.refresh();
  }

  dispose(): void {
    this.cancelGesture();
    this.endMode();
    for (const cleanup of this.cleanups) cleanup();
    this.presence.dispose();
    this.scene.dispose();
    this.painters.clear();
    this.diffListeners.clear();
  }

  // ---- Drawing

  /** Asks for the canvas to be painted again. */
  invalidate(): void {
    for (const paint of this.painters) paint();
  }

  onInvalidate(paint: () => void): () => void {
    this.painters.add(paint);
    return () => this.painters.delete(paint);
  }

  /** Reports scene changes. The listener first gets everything there is. */
  onSceneDiff(listener: (diff: SceneDiff) => void): () => void {
    this.refresh();
    const nodes = this.scene.getRenderTree();
    listener({ upsert: nodes, remove: [], order: nodes.map((node) => node.id) });
    this.diffListeners.add(listener);
    return () => this.diffListeners.delete(listener);
  }

  /** Brings the scene up to date with the document. */
  refresh(): void {
    if (!this.scene.stale) return;
    const isNewPage = this.leaveDeletedPage();
    const diff = this.scene.rebuild();
    for (const listener of this.diffListeners) listener(diff);
    const known = this.selection.value.nodeIds.filter((id) => this.scene.getNode(id));
    if (known.length < this.selection.value.nodeIds.length) this.selection.set(known);
    if (this.hover.value && !this.scene.getNode(this.hover.value)) this.hover.publish(null);
    if (this.mode && !this.scene.getNode(this.mode.nodeId)) this.endMode();
    this.mode?.refresh?.();
    this.revision.publish(this.revision.value + 1);
    if (isNewPage) this.resetView();
    this.invalidate();
  }

  overlay(): OverlayItem[] {
    return buildOverlay(this);
  }

  get gesture(): Gesture | undefined {
    return this.active?.isDrag ? this.active.gesture : undefined;
  }

  // ---- Editing a layer from the inside

  get mode(): CanvasMode | undefined {
    return this.modes.value;
  }

  get textEditing(): TextEditing | undefined {
    return this.mode instanceof TextEditing ? this.mode : undefined;
  }

  get vectorEditing(): VectorEditing | undefined {
    return this.mode instanceof VectorEditing ? this.mode : undefined;
  }

  startMode(mode: CanvasMode): void {
    this.endMode();
    this.selection.set([mode.nodeId]);
    this.modes.publish(mode);
    this.updateHover();
    this.invalidate();
  }

  endMode(): void {
    const { mode } = this;
    if (!mode) return;
    this.modes.publish(undefined);
    mode.end();
    this.updateHover();
    this.invalidate();
  }

  /** What shapes the texts. Call it again when fonts have arrived. */
  setTextShaper(shaper: TextShaper | undefined): void {
    this.shaper = this.commands.shaper = shaper;
    this.scene.setTextShaper(shaper);
    this.invalidate();
  }

  get textShaper(): TextShaper | undefined {
    return this.shaper;
  }

  /** Starts typing in a text: at a point, or with everything selected. */
  editText(id: string, { at, isNew }: { at?: PointerInput; isNew?: boolean } = {}): void {
    this.refresh();
    const node = this.scene.getNode(id);
    if (node?.type !== 'TEXT' || node.locked || !this.shaper) return;
    const editing = new TextEditing(this, this.shaper, id, isNew);
    this.startMode(editing);
    if (!at) return editing.selectAll();
    editing.pointerDown({ ...at, clicks: 1, shift: false });
    if ((at.clicks ?? 1) > 1) editing.select(...wordAt(editing.text, editing.selection.value.focus));
  }

  /** Starts changing the points of a vector or of a simple shape. */
  editVector(id: string, tool?: VectorTool): VectorEditing | undefined {
    this.refresh();
    const node = this.scene.getNode(id);
    if (!hasPoints(node) || node.locked || isInsideInstance(id)) return undefined;
    const editing = new VectorEditing(this, id, tool);
    this.startMode(editing);
    return editing;
  }

  /**
   * Undo and redo can bring back a vector that has only its first point. Nothing of it can be
   * seen, so the pen takes it up again and removes it when no other point follows.
   */
  resumeDrawing(): void {
    if (this.mode) return;
    const ids =
      this.activeTool === 'pen'
        ? this.scene.getRenderTree().map(({ id }) => id)
        : this.selection.value.nodeIds;
    for (const id of ids) {
      const node = this.scene.getNode(id);
      const network = node?.type === 'VECTOR' && !isInsideInstance(id) ? node.properties.vectorNetwork : undefined;
      const [point] = network?.vertices ?? [];
      if (!point || network!.segments.length > 0) continue;
      return this.editVector(id, 'pen')?.startFrom(point.id);
    }
  }

  /** The text under a point of the canvas that can be edited. */
  textAt(screen: Point): string | undefined {
    const leaf = this.leafAt(screen);
    return leaf && this.scene.getNode(leaf)?.type === 'TEXT' ? leaf : undefined;
  }

  /** Enter opens what is selected: a text, the points of a shape, or the layers in a container. */
  enterSelection(): void {
    const nodes = this.selectedNodes();
    const [node] = nodes;
    if (nodes.length === 1 && node!.type === 'TEXT') this.editText(node!.id);
    else if (nodes.length === 1 && this.openLayer?.(node!.id)) return;
    else if (nodes.length === 1 && hasPoints(node) && !isInsideInstance(node.id))
      this.editVector(node.id);
    else this.selectChildren();
  }

  // ---- Pages

  get pageId(): string | null {
    return this.scene.pageId;
  }

  setPage(pageId: string): void {
    if (pageId === this.scene.pageId) return;
    this.cancelGesture();
    this.showPage(pageId);
    this.refresh();
    const camera = this.cameras.get(pageId);
    if (camera) this.camera.set(camera);
    else this.resetView();
  }

  stepPage(direction: 1 | -1): void {
    const pages = this.commands.pages();
    const next = pages.findIndex((page) => page.id === this.pageId) + direction;
    if (pages[next]) this.setPage(pages[next].id);
  }

  // ---- Selection

  selectedNodes(): SceneNode[] {
    return this.selection.value.nodeIds
      .map((id) => this.scene.getNode(id))
      .filter((node) => node !== undefined);
  }

  /** The selected layers that can be changed on the canvas, without layers inside each other. */
  movableIds(): string[] {
    const ids = topmost(this.scene, this.selection.value.nodeIds);
    return ids.filter((id) => !isInsideInstance(id) && !this.scene.getNode(id)?.locked);
  }

  /** What moves when the selection is dragged. Layers inside of an instance only move with it. */
  draggableIds(): string[] {
    const ids = this.selection.value.nodeIds.map((id) => splitId(id).instanceId);
    return topmost(this.scene, [...new Set(ids)]).filter((id) => !this.scene.getNode(id)?.locked);
  }

  /** Everything beside the selection, or everything directly on the page. */
  selectAll(): void {
    const parents = new Set(this.selectedNodes().map((node) => node.parentId));
    const [parent] = parents.size === 1 ? parents : [this.pageId];
    const isUsable = (id: string) => {
      const node = this.scene.getNode(id);
      return Boolean(node?.visible && !node.locked);
    };
    this.selection.set(this.scene.childrenOf(parent ?? this.pageId).filter(isUsable));
  }

  selectChildren(): void {
    const children = this.selectedNodes().flatMap((node) => node.children);
    if (children.length > 0) this.selection.set(children);
  }

  selectParent(): void {
    const parents = this.selectedNodes()
      .map((node) => node.parentId)
      .filter((id): id is string => id !== null && id !== this.pageId);
    if (parents.length > 0) this.selection.set(parents);
  }

  /** Follows the order in the layer list, which starts with the frontmost layer. */
  selectSibling(direction: 1 | -1): void {
    const node = this.selectedNodes()[0];
    if (!node) return;
    const siblings = [...this.scene.childrenOf(node.parentId ?? this.pageId)].reverse();
    const next = (siblings.indexOf(node.id) + direction + siblings.length) % siblings.length;
    if (siblings[next]) this.selection.set([siblings[next]]);
  }

  /** Leaves the current state one step at a time. */
  escape(): void {
    if (this.active) this.cancelGesture();
    else if (this.mode) {
      if (this.mode.escape?.()) return;
      this.endMode();
      this.setTool('move');
    } else if (this.activeTool !== 'move') this.setTool('move');
    else this.selection.clear();
  }

  canUngroup(): boolean {
    return this.selectedNodes().some(
      ({ id, type, children }) =>
        !isInsideInstance(id) &&
        children.length > 0 &&
        (type === 'GROUP' || type === 'FRAME' || type === 'SECTION'),
    );
  }

  // ---- Components

  /** The component that the selected instances have in common. */
  private shownComponent(): string | undefined {
    const components = new Set(this.selectedNodes().map((node) => node.component));
    return components.size === 1 ? [...components][0] : undefined;
  }

  canGoToComponent(): boolean {
    const component = this.shownComponent();
    return component !== undefined && this.commands.components.stateOf(component) === undefined;
  }

  /** Shows a component on its page and selects it. Without one, that of the selected instances. */
  goToComponent(component = this.shownComponent()): void {
    if (component) this.goToLayer(component);
  }

  /**
   * Shows a layer on its page and selects it. `isReadable` also goes closer to one that is too
   * small to see. Returns whether there is such a layer.
   */
  goToLayer(id: string, { isReadable = false } = {}): boolean {
    this.refresh();
    const page = this.pageOf(id);
    if (!page) return false;
    this.setPage(page);
    const node = this.scene.getNode(id);
    if (!node) return false;
    this.selection.set([id]);
    const { width, height } = this.visibleArea();
    const { zoom } = this.camera.value;
    // Far away, a text can be in view without anybody seeing it.
    if (isReadable && zoom < 1 && Math.min(node.bounds.width, node.bounds.height) * zoom < SMALLEST_SEEN)
      this.camera.fit(node.bounds, this.view);
    else if (containsRect(this.visibleArea(), node.bounds)) return true;
    else if (node.bounds.width > width || node.bounds.height > height) this.zoomToSelection();
    else this.camera.centerOn(node.bounds, this.view);
    return true;
  }

  canRestoreComponent(): boolean {
    const component = this.shownComponent();
    const state = component && this.commands.components.stateOf(component);
    return state === 'removed' || state === 'plain';
  }

  restoreComponent(): void {
    const component = this.shownComponent();
    const [id] = this.selection.value.nodeIds;
    if (component && id) this.commands.components.restore(component, id);
  }

  canAlign(): boolean {
    const nodes = this.selectedNodes();
    const parent = nodes[0]?.parentId ? this.scene.getNode(nodes[0].parentId) : undefined;
    return nodes.length > 1 || Boolean(nodes[0] && parent && parent.type !== 'PAGE');
  }

  toggleRatioLock(): void {
    const locks = this.selectedNodes().some((node) => !node.properties.lockAspectRatio);
    this.commands.edit(this.selection.value.nodeIds, () => ({ lockAspectRatio: locks }));
  }

  // ---- View

  resizeView(size: Size): void {
    const isFirst = this.view.width === 0;
    this.view = size;
    if (isFirst) this.resetView();
    this.invalidate();
  }

  /** The part of the page that can be seen, in the world. */
  visibleArea(): Rect {
    const { x, y, zoom } = this.camera.value;
    return { x, y, width: this.view.width / zoom, height: this.view.height / zoom };
  }

  zoomStep(direction: 1 | -1): void {
    this.camera.step(direction, this.viewCenter());
  }

  zoomTo(zoom: number): void {
    this.camera.zoomTo(zoom, this.viewCenter());
  }

  zoomToFit(): void {
    const area = this.contentArea();
    if (area) this.camera.fit(area, this.view);
    else this.camera.set({ x: 0, y: 0, zoom: 1 });
  }

  zoomToSelection(): void {
    const area = unionRects(this.selectedNodes().map((node) => node.bounds));
    if (area) this.camera.fit(area, this.view, 80, 8);
  }

  /** Goes through the frames on the page from left to right. */
  stepFrame(direction: 1 | -1, zooms: boolean): void {
    const frames = this.labelledFrames().filter((frame) => !frame.isSection);
    frames.sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
    if (frames.length === 0) return;
    const selected = this.selection.value.nodeIds[0];
    const path = new Set(selected ? this.scene.pathTo(selected) : []);
    const current = frames.findIndex((frame) => path.has(frame.id));
    const start = current < 0 && direction < 0 ? 0 : current;
    const frame = frames[(start + direction + frames.length) % frames.length]!;
    this.selection.set([frame.id]);
    if (zooms) this.zoomToSelection();
    else this.camera.centerOn(frame.bounds, this.view);
  }

  wheel(input: WheelInput): void {
    this.camera.wheel(input, this.settings.value);
  }

  changeSettings(change: Partial<EditorSettings>): void {
    this.settings.publish({ ...this.settings.value, ...change });
  }

  /** Frames and sections whose name is shown on the canvas. */
  labelledFrames(): LabelledFrame[] {
    if (this.labelled?.revision !== this.revision.value) {
      const frames: LabelledFrame[] = [];
      const visit = (ids: readonly string[]) => {
        for (const id of ids) {
          const node = this.scene.getNode(id);
          if (!node?.visible || !(isOpen(node) || isLoose(node))) continue;
          const isSection = node.type === 'SECTION';
          const isComponent = node.type === 'COMPONENT' || node.type === 'COMPONENT_SET';
          frames.push({ id, name: node.name, bounds: node.bounds, isSection, isComponent });
          if (isSection) visit(node.children);
        }
      };
      visit(this.scene.topLevel());
      this.labelled = { revision: this.revision.value, frames };
    }
    return [...this.labelled!.frames];
  }

  // ---- Tools and keyboard

  get activeTool(): ToolId {
    return this.tool.value;
  }

  setTool(tool: ToolId): void {
    if (this.active?.isDrag) this.cancelGesture();
    if (this.mode?.setTool?.(tool)) return;
    if (this.mode && tool !== 'move') this.endMode();
    if (tool !== this.activeTool) this.lockedTool.publish(undefined);
    this.tool.publish(tool);
  }

  /** Chooses a tool and keeps it for many layers. Tools that make one at a time are just chosen. */
  lockTool(tool: ToolId): void {
    this.setTool(tool);
    if (toolById(tool).canRepeat && this.activeTool === tool) this.lockedTool.publish(tool);
  }

  /** After something was drawn. What was drawn stays selected, also when the tool stays. */
  finishTool(): void {
    const { activeTool } = this;
    const isKept = this.settings.value.keepTool || this.lockedTool.value === activeTool;
    if (!isKept || !toolById(activeTool).canRepeat) this.setTool('move');
  }

  /** While the space bar is held, dragging moves the canvas with every tool. */
  holdSpace(held: boolean): void {
    this.spaceHeld = held;
    this.updateHover();
  }

  /** Whether a key press is a shortcut, written the way the shortcut sheet shows it. */
  matches(keys: string, event: KeyInput): boolean {
    return matchesKeys(keys, event, {
      mac: this.mac,
      layout: this.settings.value.keyboardLayout,
    });
  }

  /** Returns whether the key did something, so the browser should not react to it too. */
  keyDown(event: KeyInput): boolean {
    if (this.active?.isDrag && event.key !== 'Escape') return false;
    if (this.mode?.keyDown?.(event)) return true;
    if (this.nudge(event)) return true;
    const action = ACTIONS.find(({ keys }) => keys.some((k) => this.matches(k, event)));
    if (!action) return false;
    // Known shortcuts never fall through to the browser, for example ⌘R to a reload.
    if (action.isEnabled && !action.isEnabled(this)) return true;
    if (!event.repeat || action.repeats) action.run(this);
    return true;
  }

  // ---- Pointer

  pointerDown(input: PointerInput): void {
    if (this.active) return;
    this.refresh();
    this.pointer = input;
    const gesture = this.startGesture(input);
    if (!gesture) return;
    this.active = { gesture, start: { x: input.x, y: input.y }, isDrag: false };
    this.hover.publish(null);
    if (gesture instanceof PanGesture) this.cursor.publish('grabbing');
  }

  pointerMove(input: PointerInput): void {
    this.pointer = input;
    this.presence.update({ cursor: this.camera.screenToWorld(input) });
    const { active } = this;
    if (!active) return this.updateHover();
    if (!active.isDrag) {
      const distance = Math.hypot(input.x - active.start.x, input.y - active.start.y);
      if (distance < DRAG_THRESHOLD) return;
      active.isDrag = true;
      if (active.gesture.cursor) this.cursor.publish(active.gesture.cursor);
    }
    this.refresh();
    active.gesture.move(input);
    this.invalidate();
  }

  pointerUp(input: PointerInput): void {
    const { active } = this;
    if (!active) return;
    if (active.isDrag) active.gesture.move(input);
    this.active = undefined;
    if (active.isDrag) active.gesture.drop?.(input);
    else active.gesture.click?.(input);
    this.pointer = input;
    this.updateHover();
    this.invalidate();
  }

  pointerLeave(): void {
    if (this.active) return;
    this.pointer = undefined;
    this.presence.update({ cursor: null });
    this.hover.publish(null);
  }

  /** Stops the running gesture and takes its changes back. */
  cancelGesture(): void {
    const { active } = this;
    this.active = undefined;
    if (active?.isDrag) active.gesture.cancel?.();
    this.updateHover();
    this.invalidate();
  }

  /** Selects what a right click hits, and tells which menu belongs there. */
  contextTarget(screen: Point, deep = false): 'layer' | 'canvas' {
    this.cancelGesture();
    this.refresh();
    const leaf = this.frameLabelAt(screen) ?? this.leafAt(screen);
    if (!leaf) {
      this.selection.clear();
      return 'canvas';
    }
    if (!this.isSelected(leaf)) this.selection.set([this.targetFor(leaf, { deep })]);
    return 'layer';
  }

  /** Pastes centred on a point of the canvas, into the frame that is there. */
  pasteAt(screen: Point): void {
    const at = this.camera.screenToWorld(screen);
    const parentId =
      this.scene.containerAt(at, isOpen) ?? this.pageId;
    this.commands.paste({ at, parentId });
  }

  // ---- Helpers

  private startGesture(input: PointerInput): Gesture | undefined {
    const { activeTool } = this;
    if (input.button === 1 || (!input.button && (activeTool === 'hand' || this.spaceHeld)))
      return new PanGesture(this, input);
    if (input.button) return undefined;
    if (this.mode) {
      const gesture = this.mode.pointerDown(input);
      if (gesture) return gesture;
      this.endMode();
      this.refresh();
    }
    if (activeTool === 'pen') return this.startPen(input);
    if (activeTool === 'pencil')
      return new SketchGesture(this, input, { drop: (points) => this.addSketch(points) });
    if (activeTool === 'comment') {
      const place = (to: Point) =>
        this.onComment?.(this.camera.screenToWorld(to), this.leafAt(to));
      return { cursor: 'copy', move: () => undefined, click: place, drop: place };
    }
    if (activeTool !== 'move' && activeTool !== 'scale') return new DrawGesture(this, activeTool, input);

    const handle = this.handleAt(input);
    return handle ? this.startHandle(handle, input) : this.startOnLayer(input);
  }

  /** The pen goes on from the open end of a line, or starts a new layer. */
  private startPen(input: PointerInput): Gesture {
    const near = [...this.selection.value.nodeIds, this.leafAt(input)];
    for (const id of near) {
      const node = id ? this.scene.getNode(id) : undefined;
      if (node?.type !== 'VECTOR' || node.locked || isInsideInstance(node.id)) continue;
      if (!new VectorEditing(this, node.id).openEndAt(input)) continue;
      return this.editVector(node.id, 'pen')!.penGesture(input);
    }
    let editing: VectorEditing | undefined;
    let vertexId = '';
    const begin = () => {
      const pointer = this.camera.screenToWorld(input);
      const at = { x: Math.round(pointer.x), y: Math.round(pointer.y) };
      vertexId = newId();
      this.commands.beginGesture();
      const network = addVertex(emptyNetwork(), at, vertexId);
      const id = this.commands.createVector(network, parentAt(this, pointer), toolLook('pen'));
      editing = new VectorEditing(this, id, 'pen', true);
      this.startMode(editing);
      editing.startFrom(vertexId);
    };
    return {
      cursor: 'crosshair',
      hidesHandles: true,
      move: (to) => {
        if (!editing) begin();
        const { transform } = this.scene.getNode(editing!.nodeId)!;
        editing!.startFrom(vertexId, applyMatrix(invertMatrix(transform), this.camera.screenToWorld(to)));
      },
      click: begin,
      cancel: () => this.commands.cancelGesture(),
    };
  }

  /** The pencil stays in hand, because a drawing takes many lines. */
  private addSketch(points: Point[]): void {
    const network = networkFromSketch(points, this.camera.value.zoom);
    if (network) this.commands.createVector(network, parentAt(this, points[0]!), toolLook('pencil'));
  }

  private startOnLayer(input: PointerInput): Gesture {
    const label = this.frameLabelAt(input);
    const leaf = label ?? this.leafAt(input);
    // What is selected can be dragged by its transparent parts too. A click picks what shows there.
    const held = label ?? this.leafAt(input, new Set(this.selection.value.nodeIds));
    if (held && held !== leaf && !(input.mod && !this.selection.has(held)))
      return new MoveGesture(this, input, () => this.startOnLeaf(leaf, input).click?.(input));
    return this.startOnLeaf(leaf, input, label);
  }

  private startOnLeaf(leaf: string | undefined, input: PointerInput, label?: string): Gesture {
    if (!leaf) {
      if (!input.shift) this.selection.clear();
      return new MarqueeGesture(this, input, () => undefined);
    }
    const target = label ?? this.targetFor(leaf, { deep: input.mod });
    if (this.isSelected(leaf) && !(input.mod && !this.selection.has(leaf)))
      return new MoveGesture(this, input, () => this.clickSelected(leaf, input));

    const node = this.scene.getNode(target)!;
    const isBackground =
      !label && !input.mod && target === leaf && node.children.length > 0 &&
      node.type !== 'COMPONENT' && (isOpen(node) || isLoose(node));
    if (isBackground) {
      if (!input.shift) this.selection.clear();
      return new MarqueeGesture(this, input, () => this.selection.select(target, input.shift));
    }
    this.selection.select(target, input.shift);
    return new MoveGesture(this, input);
  }

  private startHandle(handle: Handle, input: PointerInput): Gesture {
    const frame = selectionFrame(this)!;
    if (handle.kind === 'resize') return new ResizeGesture(this, frame, handle, input);
    if (handle.kind === 'rotate')
      // The area around a corner may cover another layer, which must stay easy to click.
      return new RotateGesture(this, frame, input, () => this.startOnLayer(input).click?.(input));
    return new LineEndGesture(this, frame.line!, handle.end);
  }

  /** A click on something that is already selected narrows the selection down. */
  private clickSelected(leaf: string, input: PointerInput): void {
    const { shift, mod, clicks = 1 } = input;
    const target = this.targetFor(leaf, { deep: mod, enter: clicks > 1 });
    if (clicks > 1 && !shift && this.selection.has(target) && target === leaf) {
      if (this.scene.getNode(leaf)?.type === 'TEXT') return this.editText(leaf, { at: input });
      if (this.openLayer?.(leaf) || this.editVector(leaf)) return;
    }
    if (shift) this.selection.select(target, true);
    else this.selection.set([target]);
  }

  private handleAt(screen: Point): Handle | undefined {
    return this.activeTool === 'move' || this.activeTool === 'scale'
      ? handleAt(this, screen)
      : undefined;
  }

  private leafAt(screen: Point, solid?: ReadonlySet<string>): string | undefined {
    const tolerance = HIT_TOLERANCE / this.camera.value.zoom;
    return this.scene.hitTest(this.camera.screenToWorld(screen), { tolerance, solid });
  }

  private frameLabelAt({ x, y }: Point): string | undefined {
    const point = { x, y, width: 0, height: 0 };
    return frameLabels(this)
      .filter(({ id, box }) => containsRect(box, point) && !this.scene.getNode(id)?.locked)
      .pop()?.id;
  }

  private targetFor(leaf: string, options: { deep?: boolean; enter?: boolean } = {}): string {
    return pickTarget(this.scene, leaf, { ...options, selected: this.selection.value.nodeIds });
  }

  private isSelected(leaf: string): boolean {
    return this.scene.isWithin(leaf, new Set(this.selection.value.nodeIds));
  }

  private updateHover(): void {
    if (this.active) return;
    const { pointer, activeTool } = this;
    if (this.spaceHeld || activeTool === 'hand') {
      this.cursor.publish('grab');
      this.hover.publish(null);
      return;
    }
    const own = pointer && this.mode?.cursorAt(pointer);
    if (own) {
      this.cursor.publish(own);
      this.hover.publish(null);
      return;
    }
    if (activeTool !== 'move' && activeTool !== 'scale') {
      const cursors: Partial<Record<ToolId, string>> = { text: 'text', comment: 'copy' };
      this.cursor.publish(cursors[activeTool] ?? 'crosshair');
      this.hover.publish(null);
      return;
    }
    const handle = pointer && !this.mode ? this.handleAt(pointer) : undefined;
    this.cursor.publish(handle?.cursor ?? 'default');
    if (!pointer || handle) return this.hover.publish(null);
    const label = this.frameLabelAt(pointer);
    const leaf = label ? undefined : this.leafAt(pointer);
    this.hover.publish(label ?? (leaf ? this.targetFor(leaf, { deep: pointer.mod }) : null));
  }

  private nudge(event: KeyInput): boolean {
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    const step = event.shiftKey ? 10 : 1;
    const direction = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    }[event.key];
    if (!direction) return false;
    const ids = this.movableIds();
    if (ids.length > 0) this.commands.move(ids, direction.x * step, direction.y * step);
    else if (this.selection.value.nodeIds.length === 0)
      this.camera.pan(direction.x * step * 40, direction.y * step * 40);
    return true;
  }

  private viewCenter(): Point {
    return { x: this.view.width / 2, y: this.view.height / 2 };
  }

  private contentArea(): Rect | undefined {
    return unionRects(
      this.scene
        .topLevel()
        .map((id) => this.scene.getNode(id))
        .filter((node) => node?.visible)
        .map((node) => node!.bounds),
    );
  }

  /**
   * A page that is opened for the first time shows everything on it. It starts at the origin
   * when that is enough, so two people who open the same file look at the same place.
   */
  private resetView(): void {
    if (this.view.width === 0) return;
    this.camera.set({ x: 0, y: 0, zoom: 1 });
    const area = this.contentArea();
    if (area && !containsRect(this.visibleArea(), area)) this.zoomToFit();
  }

  private showPage(pageId: string | null): void {
    if (this.pageId) this.cameras.set(this.pageId, this.camera.value);
    this.selection.clear();
    this.hover.publish(null);
    this.scene.setPage(pageId);
    this.presence.update({ pageId });
  }

  /** Shows the first page when there is none yet or the current one is gone. */
  private leaveDeletedPage(): boolean {
    const pages = this.commands.pages();
    if (pages.some((page) => page.id === this.pageId)) return false;
    const next = pages[0]?.id ?? null;
    if (next === this.pageId) return false;
    this.showPage(next);
    return next !== null;
  }

  /** Undo can bring back a selection on another page. */
  private restoreSelection(nodeIds: readonly string[], anchor?: string): void {
    const page = nodeIds.length > 0 ? this.pageOf(nodeIds[0]!) : undefined;
    if (page && page !== this.pageId) this.setPage(page);
    this.selection.set(
      nodeIds.filter((id) => this.scene.getNode(id)),
      anchor,
    );
  }

  /** The page that a layer is on, or nothing when the layer is gone. */
  pageOf(id: string): string | undefined {
    const { instanceId, path } = splitId(id);
    let page: string | undefined;
    for (let current: string | null = instanceId; current; current = this.store.parentOf(current)) {
      const node = this.store.getNode(current, false);
      if (!node) return undefined;
      if (node.type === 'PAGE') page = current;
    }
    // A layer that a component no longer has is gone from its instances as well.
    if (path && page === this.pageId && !this.scene.getNode(id)) return undefined;
    return page;
  }
}
