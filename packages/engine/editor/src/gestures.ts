import { defaultNodeProperties, type NodeProperties } from '@design-studio/document';
import {
  applyMatrix,
  containsRect,
  DEGREES,
  fitCurves,
  invertMatrix,
  multiplyMatrix,
  networkFromCurves,
  rectCenter,
  rectFromPoints,
  snapAngle,
  translateMatrix,
  unionRects,
  type Network,
  type Point,
  type Rect,
} from '@design-studio/geometry';
import type { SceneNode } from '@design-studio/scene';
import { rotationAbout } from './commands.js';
import { canHold, cargoOf, isLoose, isOpen, type Cargo } from './containers.js';
import type { EditorController } from './controller.js';
import {
  freeze,
  lineBetween,
  parentTransform,
  stretch,
  stretchInParent,
  type Frozen,
  type Patches,
} from './placement.js';
import { lineEndsInWorld, type Handle, type SelectionFrame } from './selection-frame.js';
import { toolById, toolLook, type ToolId } from './tools.js';

/** Coordinates are in CSS pixels relative to the canvas. */
export type PointerInput = {
  x: number;
  y: number;
  button?: number;
  /** 2 for the second press of a double click. */
  clicks?: number;
  shift?: boolean;
  alt?: boolean;
  /** ⌘ on macOS, Ctrl elsewhere. */
  mod?: boolean;
};

/** What happens between pressing and releasing the pointer. */
export interface Gesture {
  readonly cursor?: string;
  /** Hide the handles, because they would cover what is being changed. */
  readonly hidesHandles?: boolean;
  /** Called only after the pointer has moved far enough to be a drag. */
  move(input: PointerInput): void;
  /** Called instead of `drop` when the pointer hardly moved. */
  click?(input: PointerInput): void;
  drop?(input: PointerInput): void;
  cancel?(): void;
}

const round = ({ x, y }: Point): Point => ({ x: Math.round(x), y: Math.round(y) });

export class PanGesture implements Gesture {
  readonly cursor = 'grabbing';
  constructor(
    private readonly controller: EditorController,
    private last: Point,
  ) {}
  move({ x, y }: PointerInput): void {
    this.controller.camera.pan(this.last.x - x, this.last.y - y);
    this.last = { x, y };
  }
}

export class MarqueeGesture implements Gesture {
  private readonly start: Point;
  private readonly kept: string[];
  constructor(
    private readonly controller: EditorController,
    input: PointerInput,
    private readonly onClick: () => void,
  ) {
    this.start = controller.camera.screenToWorld(input);
    this.kept = input.shift ? [...controller.selection.value.nodeIds] : [];
  }

  move(input: PointerInput): void {
    const area = rectFromPoints(this.start, this.controller.camera.screenToWorld(input));
    this.controller.marquee = area;
    this.controller.selection.set([...this.kept, ...this.inside(area)]);
    this.controller.invalidate();
  }

  click(): void {
    this.onClick();
  }

  drop(): void {
    this.controller.marquee = undefined;
    this.controller.invalidate();
  }

  cancel(): void {
    this.controller.selection.set(this.kept);
    this.drop();
  }

  /** A frame counts only when it is covered completely; otherwise its layers are picked. */
  private inside(area: Rect): string[] {
    const { scene } = this.controller;
    const pick = (ids: readonly string[], lookInside: boolean): string[] =>
      ids.flatMap((id) => {
        const node = scene.getNode(id);
        if (!node || !node.visible || node.locked) return [];
        const opens = isOpen(node) || isLoose(node);
        if (lookInside && opens && node.children.length > 0) {
          if (containsRect(area, node.bounds)) return [id];
          return scene.intersects(id, area) ? pick(node.children, isLoose(node)) : [];
        }
        return scene.intersects(id, area) ? [id] : [];
      });
    return pick(scene.topLevel(), true);
  }
}

/** What can go into a set is decided by `canHold`. */
const takesLayers = (node: SceneNode) => isOpen(node) || node.type === 'COMPONENT_SET';

type Dragged = { frozen: Frozen; parentId: string | null; index: number };

export class MoveGesture implements Gesture {
  readonly hidesHandles = true;
  private readonly start: Point;
  private items?: Dragged[];
  private area?: Rect;
  private cargo?: Cargo;

  constructor(
    private readonly controller: EditorController,
    input: PointerInput,
    private readonly onClick?: (input: PointerInput) => void,
  ) {
    this.start = controller.camera.screenToWorld(input);
  }

  move(input: PointerInput): void {
    const { commands, camera } = this.controller;
    this.items ??= this.begin(Boolean(input.alt));
    const pointer = camera.screenToWorld(input);
    let delta = round({ x: pointer.x - this.start.x, y: pointer.y - this.start.y });
    if (input.shift)
      delta = Math.abs(delta.x) >= Math.abs(delta.y) ? { x: delta.x, y: 0 } : { x: 0, y: delta.y };
    this.changeParents(pointer);
    commands.placeInWorld(
      this.items.map(({ frozen }) => ({
        id: frozen.id,
        transform: multiplyMatrix(translateMatrix(delta.x, delta.y), frozen.transform),
      })),
    );
  }

  click(input: PointerInput): void {
    this.onClick?.(input);
  }

  drop(): void {
    this.controller.commands.endGesture();
  }

  cancel(): void {
    this.controller.commands.cancelGesture();
  }

  private begin(duplicates: boolean): Dragged[] {
    const { commands, scene } = this.controller;
    commands.beginGesture();
    const movable = this.controller.draggableIds();
    const ids = duplicates && movable.length > 0 ? commands.duplicate(movable, { x: 0, y: 0 }) : movable;
    const items = ids.map((id) => {
      const frozen = freeze(scene, id)!;
      return {
        frozen,
        parentId: frozen.parentId,
        index: scene.childrenOf(frozen.parentId).indexOf(id),
      };
    });
    this.area = unionRects(items.map(({ frozen }) => scene.getNode(frozen.id)!.bounds));
    return items;
  }

  /** Layers join the frame under the pointer and leave the one they came from. */
  private changeParents(pointer: Point): void {
    const { scene, commands } = this.controller;
    const items = this.items!.filter(({ parentId }) => {
      const parent = parentId ? scene.getNode(parentId) : undefined;
      return !parentId || (parent && (parent.type === 'PAGE' || takesLayers(parent)));
    });
    if (items.length === 0) return;
    const dragged = new Set(items.map(({ frozen }) => frozen.id));
    const hasSection = items.some(({ frozen }) => frozen.type === 'SECTION');
    const area = this.area!;
    this.cargo ??= cargoOf(scene, [...dragged]);
    const target =
      scene.containerAt(pointer, (node: SceneNode) => {
        if (!takesLayers(node) || (hasSection && node.type !== 'SECTION')) return false;
        const isLarger = area.width > node.bounds.width && area.height > node.bounds.height;
        const isOrigin = items.some(({ parentId }) => parentId === node.id);
        return (
          (isOrigin || !isLarger) &&
          !scene.isWithin(node.id, dragged) &&
          (isOrigin || canHold(scene, node.id, this.cargo!))
        );
      }) ?? scene.pageId;
    const returning = items.filter(({ parentId }) => parentId === target);
    const joining = items.filter(({ parentId }) => parentId !== target);
    const isElsewhere = ({ frozen }: Dragged) => scene.getNode(frozen.id)?.parentId !== target;
    for (const item of returning.filter(isElsewhere))
      commands.reparent(item.frozen.id, target, item.index);
    const arriving = joining.filter(isElsewhere).map(({ frozen }) => frozen.id);
    if (arriving.length > 0) commands.reparent(arriving, target);
  }
}

export class ResizeGesture implements Gesture {
  readonly cursor: string;
  private readonly items: Frozen[];
  private readonly originals = new Map<string, Frozen>();
  private readonly grab: Point;
  private readonly scales: boolean;
  private readonly locksRatio: boolean;

  constructor(
    private readonly controller: EditorController,
    private readonly frame: SelectionFrame,
    private readonly handle: Extract<Handle, { kind: 'resize' }>,
    input: PointerInput,
  ) {
    this.cursor = handle.cursor;
    this.scales = controller.activeTool === 'scale';
    this.items = controller.movableIds().map((id) => freeze(controller.scene, id)!);
    this.locksRatio = this.items.some(({ properties }) => properties.lockAspectRatio);
    const remember = (node: Frozen) => {
      this.originals.set(node.id, node);
      node.children.forEach(remember);
    };
    this.items.forEach(remember);
    // The pointer rarely hits the edge exactly; keep that distance during the drag.
    const pointer = this.toFrame(input);
    const { x, y, width, height } = frame.box;
    this.grab = {
      x: pointer.x - (handle.x < 0 ? x : x + width),
      y: pointer.y - (handle.y < 0 ? y : y + height),
    };
  }

  move(input: PointerInput): void {
    const { box } = this.frame;
    const { handle } = this;
    const pointer = this.toFrame(input);
    const target = { x: pointer.x - this.grab.x, y: pointer.y - this.grab.y };
    const center = rectCenter(box);
    const fixed = {
      x: handle.x === 0 || input.alt ? center.x : handle.x < 0 ? box.x + box.width : box.x,
      y: handle.y === 0 || input.alt ? center.y : handle.y < 0 ? box.y + box.height : box.y,
    };
    const extent = (side: number, to: number, from: number, size: number) => {
      if (side === 0 || size === 0) return 1;
      const wanted = Math.round((to - from) * side * (input.alt ? 2 : 1));
      return (wanted === 0 ? 1 : wanted) / size;
    };
    const factor = {
      x: extent(handle.x, target.x, fixed.x, box.width),
      y: extent(handle.y, target.y, fixed.y, box.height),
    };
    if (input.shift || this.scales || this.locksRatio) {
      const size =
        handle.x && handle.y
          ? Math.max(Math.abs(factor.x), Math.abs(factor.y))
          : Math.abs(handle.x ? factor.x : factor.y);
      factor.x = Math.sign(factor.x) * size;
      factor.y = Math.sign(factor.y) * size;
    }
    this.apply(factor, fixed);
  }

  drop(): void {
    this.controller.commands.endGesture();
  }

  cancel(): void {
    this.controller.commands.cancelGesture();
  }

  private apply(factor: Point, anchor: Point): void {
    const patches: Patches = new Map();
    if (this.items.length === 1 && this.items[0]!.type !== 'LINE')
      stretch(this.items[0]!, factor, anchor, patches, { withLook: this.scales });
    else
      for (const item of this.items) {
        const inParent = applyMatrix(invertMatrix(item.parentTransform), anchor);
        stretchInParent(item, factor, inParent, patches, this.scales);
      }
    this.controller.commands.beginGesture();
    // Start from the original each time, so nothing remains of positions passed on the way.
    this.controller.commands.applyPatches(
      new Map(
        [...patches].map(([id, patch]) => {
          const { type, properties } = this.originals.get(id)!;
          const { bounds, transform, points, textAutoResize, vectorNetwork } = properties;
          const own = type === 'TEXT' ? { textAutoResize } : vectorNetwork ? { vectorNetwork } : {};
          return [id, { bounds, transform, points, ...own, ...patch }];
        }),
      ),
    );
  }

  private toFrame(input: PointerInput): Point {
    const world = this.controller.camera.screenToWorld(input);
    return applyMatrix(invertMatrix(this.frame.transform), world);
  }
}

export class RotateGesture implements Gesture {
  readonly cursor = 'rotate';
  private readonly items: Frozen[];
  private readonly center: Point;
  private readonly startAngle: number;

  constructor(
    private readonly controller: EditorController,
    frame: SelectionFrame,
    input: PointerInput,
    private readonly onClick: () => void,
  ) {
    this.items = controller.movableIds().map((id) => freeze(controller.scene, id)!);
    this.center = applyMatrix(frame.transform, rectCenter(frame.box));
    this.startAngle = this.angleOf(input);
  }

  move(input: PointerInput): void {
    const { commands } = this.controller;
    const before = this.items.length === 1 ? this.items[0]!.properties.transform.rotation : 0;
    const step = input.shift ? 15 : 1;
    const turned = before + this.angleOf(input) - this.startAngle;
    const change = rotationAbout(this.center, Math.round(turned / step) * step - before);
    commands.beginGesture();
    commands.placeInWorld(
      this.items.map(({ id, transform }) => ({ id, transform: multiplyMatrix(change, transform) })),
    );
  }

  click(): void {
    this.onClick();
  }

  drop(): void {
    this.controller.commands.endGesture();
  }

  cancel(): void {
    this.controller.commands.cancelGesture();
  }

  private angleOf(input: PointerInput): number {
    const { x, y } = this.controller.camera.screenToWorld(input);
    return Math.atan2(y - this.center.y, x - this.center.x) / DEGREES;
  }
}

function lineProperties(
  controller: EditorController,
  parentId: string | null,
  start: Point,
  end: Point,
): Pick<NodeProperties, 'bounds' | 'points'> {
  const toParent = invertMatrix(parentTransform(controller.scene, parentId));
  return lineBetween(applyMatrix(toParent, start), applyMatrix(toParent, end));
}

export class LineEndGesture implements Gesture {
  private readonly ends: [Point, Point];
  constructor(
    private readonly controller: EditorController,
    private readonly line: SceneNode,
    private readonly end: 0 | 1,
  ) {
    this.ends = lineEndsInWorld(line);
  }

  move(input: PointerInput): void {
    const { commands, camera } = this.controller;
    const fixed = this.ends[this.end === 0 ? 1 : 0];
    const pointer = round(camera.screenToWorld(input));
    const moved = input.shift ? snapAngle(fixed, pointer, 45) : pointer;
    const [start, end] = this.end === 0 ? [moved, fixed] : [fixed, moved];
    commands.beginGesture();
    commands.edit([this.line.id], ({ properties, parentId }) => ({
      ...lineProperties(this.controller, parentId, start, end),
      transform: { ...properties.transform, matrix: [1, 0, 0, 1, 0, 0], rotation: 0 },
    }));
  }

  drop(): void {
    this.controller.commands.endGesture();
  }

  cancel(): void {
    this.controller.commands.cancelGesture();
  }
}

/** Where a new layer that starts at a point of the world belongs. */
export function parentAt(controller: EditorController, point: Point, isSection = false): string | null {
  const { scene } = controller;
  return (
    scene.containerAt(
      point,
      (node) => isOpen(node) && (node.type === 'SECTION' || !isSection),
    ) ?? scene.pageId
  );
}

/** Collects a line drawn by hand and shows it until it is finished. Points are in the world. */
export class SketchGesture implements Gesture {
  readonly cursor = 'crosshair';
  readonly hidesHandles = true;
  private readonly points: Point[];

  constructor(
    private readonly controller: EditorController,
    input: PointerInput,
    private readonly use: {
      isArea?: boolean;
      move?: (points: Point[]) => void;
      drop?: (points: Point[]) => void;
      click?: () => void;
    },
  ) {
    this.points = [controller.camera.screenToWorld(input)];
  }

  move(input: PointerInput): void {
    this.points.push(this.controller.camera.screenToWorld(input));
    this.controller.sketch = { points: this.points, isArea: this.use.isArea ?? false };
    this.use.move?.(this.points);
  }

  click(): void {
    this.use.click?.();
  }

  drop(): void {
    this.cancel();
    this.use.drop?.(this.points);
  }

  cancel(): void {
    this.controller.sketch = undefined;
  }
}

/** The smooth line for one drawn by hand. It is closed when it ends where it began. */
export function networkFromSketch(points: readonly Point[], zoom: number): Network | undefined {
  const [first, last] = [points[0]!, points.at(-1)!];
  const [length, gap] = [
    points.reduce((sum, point, at) => sum + (at ? distance(points[at - 1]!, point) : 0), 0),
    distance(first, last),
  ];
  const closes = gap < SKETCH_CLOSE / zoom && length > (SKETCH_CLOSE * 4) / zoom;
  const curves = fitCurves(closes ? [...points, first] : points, SKETCH_TOLERANCE / zoom);
  return curves.length > 0 ? networkFromCurves(curves, closes) : undefined;
}

const SKETCH_TOLERANCE = 1.5;
const SKETCH_CLOSE = 8;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

const DEFAULT_SIZE = 100;

/** Draws a new layer, inside the frame where the drag starts. */
export class DrawGesture implements Gesture {
  readonly cursor = 'crosshair';
  readonly hidesHandles = true;
  private readonly start: Point;
  private readonly pressed: PointerInput;
  private readonly existing?: string;
  private readonly parentId: string | null;
  private id?: string;

  constructor(
    private readonly controller: EditorController,
    private readonly tool: ToolId,
    input: PointerInput,
  ) {
    const pointer = controller.camera.screenToWorld(input);
    this.start = round(pointer);
    this.pressed = input;
    if (tool === 'text') this.existing = controller.textAt(input);
    this.parentId = parentAt(controller, pointer, tool === 'section');
  }

  move(input: PointerInput): void {
    this.controller.commands.beginGesture();
    this.show(round(this.controller.camera.screenToWorld(input)), input);
  }

  /** A click without dragging adds a layer of the usual size. */
  click(input: PointerInput): void {
    if (this.tool === 'text') return this.startText();
    if (toolById(this.tool).nodeType !== 'LINE') {
      this.controller.commands.beginGesture();
      this.show({ x: this.start.x + DEFAULT_SIZE, y: this.start.y + DEFAULT_SIZE }, { ...input, alt: false });
    }
    this.drop();
  }

  drop(): void {
    this.controller.finishTool();
    // The empty box and the first words in it are one step.
    if (this.tool === 'text' && this.id) this.controller.editText(this.id, { isNew: true });
    else this.controller.commands.endGesture();
  }

  cancel(): void {
    this.controller.commands.cancelGesture();
  }

  /** A click writes into the text that is there, or starts a new one that grows with its content. */
  private startText(): void {
    const { controller, start } = this;
    controller.setTool('move');
    if (this.existing) return controller.editText(this.existing, { at: this.pressed });
    const { textStyle } = defaultNodeProperties();
    const height = textStyle.fontSize * textStyle.lineHeight;
    controller.commands.beginGesture();
    const { bounds } = this.box({ x: start.x + 1, y: start.y + 1 });
    const id = controller.commands.create(
      'TEXT',
      { ...bounds, y: Math.round(bounds.y - height / 2), height },
      this.parentId,
      { ...toolLook('text'), textAutoResize: 'WIDTH_AND_HEIGHT' },
    );
    controller.editText(id, { isNew: true });
  }

  private show(pointer: Point, { shift, alt }: PointerInput): void {
    const { commands } = this.controller;
    const { nodeType, label } = toolById(this.tool);
    const shape = nodeType === 'LINE' ? this.line(pointer, shift) : this.box(pointer, shift, alt);
    if (this.id) commands.edit([this.id], () => shape);
    else
      this.id = commands.create(nodeType!, shape.bounds, this.parentId, {
        ...toolLook(this.tool),
        ...shape,
        name: label,
      });
  }

  private line(pointer: Point, snaps = false): Pick<NodeProperties, 'bounds' | 'points'> {
    const end = snaps ? snapAngle(this.start, pointer, 45) : pointer;
    return lineProperties(this.controller, this.parentId, this.start, end);
  }

  private box(pointer: Point, square = false, centered = false): Pick<NodeProperties, 'bounds'> {
    const toParent = invertMatrix(parentTransform(this.controller.scene, this.parentId));
    const from = applyMatrix(toParent, this.start);
    const to = applyMatrix(toParent, pointer);
    let size = { x: to.x - from.x, y: to.y - from.y };
    if (square) {
      const side = Math.max(Math.abs(size.x), Math.abs(size.y));
      size = { x: (Math.sign(size.x) || 1) * side, y: (Math.sign(size.y) || 1) * side };
    }
    const first = centered ? { x: from.x - size.x, y: from.y - size.y } : from;
    const box = rectFromPoints(first, { x: from.x + size.x, y: from.y + size.y });
    const bounds = { ...box, width: Math.max(1, box.width), height: Math.max(1, box.height) };
    return { bounds };
  }
}
