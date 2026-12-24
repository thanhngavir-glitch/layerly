import type { NodeType } from '@design-studio/document';
import {
  addVertex,
  applyMatrix,
  bendSegment,
  carryFaces,
  changeVertices,
  connect,
  curveOf,
  deleteAndHeal,
  deleteVertices,
  endsAt,
  faceAt,
  handleOf,
  invertMatrix,
  isSmooth,
  mirroringOf,
  moveVertices,
  multiplyMatrix,
  nearestOnCubic,
  networkFromPath,
  outlineNetwork,
  pointInPolylines,
  polygonPath,
  rectCorners,
  rectFromPoints,
  setHandle,
  setMirroring,
  sharpenVertex,
  smoothVertex,
  snapAngle,
  splitSegment,
  vertexById,
  withFaces,
  newId,
  type Cubic,
  type Face,
  type Matrix,
  type Mirroring,
  type Network,
  type NetworkVertex,
  type PathData,
  type Point,
  type SegmentEnd,
} from '@design-studio/geometry';
import type { OverlayItem, Rgba } from '@design-studio/renderer-api';
import { cornerRadii, localTransform, pathForNode, type SceneNode } from '@design-studio/scene';
import type { CanvasMode } from './canvas-mode.js';
import type { EditorController } from './controller.js';
import { networkFromSketch, SketchGesture, type Gesture, type PointerInput } from './gestures.js';
import type { KeyInput } from './keyboard.js';
import { toScreen } from './overlay.js';
import { Signal } from './signal.js';
import { toolLook, type ToolId } from './tools.js';

export type VectorTool = 'move' | 'lasso' | 'pen' | 'pencil' | 'bend' | 'paint';
export const VECTOR_TOOLS: { id: VectorTool; label: string; shortcut: string }[] = [
  { id: 'move', label: 'Move', shortcut: 'V' },
  { id: 'lasso', label: 'Lasso', shortcut: 'Q' },
  { id: 'pen', label: 'Pen', shortcut: 'P' },
  { id: 'pencil', label: 'Pencil', shortcut: '⇧P' },
  { id: 'bend', label: 'Bend', shortcut: '⌘' },
  { id: 'paint', label: 'Paint bucket', shortcut: 'B' },
];
type Hit =
  | { kind: 'handle'; end: SegmentEnd; vertexId: string }
  | { kind: 'vertex'; id: string }
  | { kind: 'segment'; id: string; t: number };
/** The layer as it was when a change began. All later positions are worked out from it. */
type Start = { network: Network; frame: Matrix; toWorld: Matrix };
/** A point of the line that is being drawn, and the handle for the next segment. */
type Step = { id: string; out: Point };

const ZERO: Point = { x: 0, y: 0 };
const WHITE: Rgba = [1, 1, 1, 1];
const VERTEX_REACH = 7;
const SEGMENT_REACH = 5;
const NUDGES: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const WITH_POINTS: ReadonlySet<NodeType> = new Set(['VECTOR', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR']);

export function hasPoints(node: SceneNode | undefined): node is SceneNode {
  return node !== undefined && WITH_POINTS.has(node.type);
}

const derived = new WeakMap<object, Network>();
/** The points of a layer. A simple shape has the ones that it would have as a vector. */
export function networkOf({ type, properties }: SceneNode): Network {
  if (type === 'VECTOR' && properties.vectorNetwork) return properties.vectorNetwork;
  let network = derived.get(properties);
  if (network) return network;
  // A rectangle keeps its corners as points that are rounded, so they stay easy to change.
  const radii = type === 'RECTANGLE' ? cornerRadii(properties) : undefined;
  const plain = { ...properties, cornerRadius: 0, cornerRadii: [0, 0, 0, 0] as typeof radii & {} };
  const path = pathForNode(type, radii ? plain : properties);
  network = networkFromPath(path ?? { windingRule: 'NONZERO', commands: [] });
  if (radii?.some((radius) => radius > 0))
    network.vertices.forEach((vertex, index) => (vertex.cornerRadius = radii[index]));
  derived.set(properties, network);
  return network;
}

/** Changing the points of a vector, and drawing new ones with the pen. */
export class VectorEditing implements CanvasMode {
  readonly kind = 'vector';
  readonly tool: Signal<VectorTool>;
  /** The ids of the selected points. */
  readonly points = new Signal<ReadonlySet<string>>(new Set());
  private steps: Step[] = [];
  private pointer?: PointerInput;
  private isBending = false;

  constructor(
    private readonly controller: EditorController,
    readonly nodeId: string,
    tool: VectorTool = 'move',
    /** The first point alone is not worth an undo step, so its step is still open. */
    private isNew = false,
  ) {
    this.tool = new Signal<VectorTool>(tool);
  }

  // ---- What the panel shows and changes

  get network(): Network {
    const node = this.controller.scene.getNode(this.nodeId);
    return node ? networkOf(node) : { vertices: [], segments: [], regions: [] };
  }

  selectedPoints(): NetworkVertex[] {
    return this.network.vertices.filter(({ id }) => this.points.value.has(id));
  }

  /** The same for all selected points, or undefined when they differ. */
  mirroring(): Mirroring | undefined {
    const { network } = this;
    const found = new Set(this.selectedPoints().map(({ id }) => mirroringOf(network, id)));
    return found.size === 1 ? [...found][0] : undefined;
  }

  setPosition(at: Partial<Point>): void {
    this.write(changeVertices(this.network, this.points.value, at));
  }

  setCornerRadius(cornerRadius: number): void {
    this.write(changeVertices(this.network, this.points.value, { cornerRadius }));
  }

  setMirroring(mirroring: Mirroring): void {
    this.write(setMirroring(this.network, this.points.value, mirroring));
  }

  select(ids: Iterable<string>): void {
    this.points.publish(new Set(ids));
    this.controller.invalidate();
  }

  choose(tool: VectorTool): void {
    this.steps = [];
    this.tool.publish(tool);
    // The pen of the main toolbar led here; from now on the tools of the layer are in charge.
    this.controller.tool.publish('move');
    this.controller.invalidate();
  }

  setTool(tool: ToolId): boolean {
    if (tool !== 'move' && tool !== 'pen' && tool !== 'pencil') return false;
    this.choose(tool);
    return true;
  }

  finish(): void {
    this.controller.endMode();
    this.controller.setTool('move');
  }

  // ---- Input

  pointerDown(input: PointerInput): Gesture | undefined {
    this.pointer = input;
    const tool = this.toolFor(input);
    if (tool === 'pen') return this.penGesture(input);
    if (tool === 'pencil')
      return new SketchGesture(this.controller, input, { drop: (points) => this.addSketch(points) });
    if (tool === 'paint') return { move: () => undefined, click: () => this.toggleFace(input) };
    if (tool === 'lasso') return this.selectingGesture(input, true);

    const hit = this.hit(input);
    if (hit?.kind === 'handle') return this.handleGesture(hit.end);
    if (tool === 'bend') {
      if (hit?.kind === 'vertex') return this.pullGesture(hit.id);
      if (hit?.kind === 'segment') return this.bendGesture(hit.id, hit.t);
    }
    if (input.clicks === 2) {
      if (!hit) {
        this.controller.tool.publish('move');
        return undefined;
      }
      if (hit.kind === 'vertex') return { move: () => undefined, click: () => this.toggleSmooth(hit.id) };
      const id = newId();
      this.write(splitSegment(this.network, hit.id, hit.t, id));
      this.select([id]);
      return this.moveGesture(id, input);
    }
    if (!hit) return this.selectingGesture(input, false);
    if (hit.kind === 'vertex') {
      const { value } = this.points;
      if (input.shift) {
        const rest = [...value].filter((id) => id !== hit.id);
        this.select(rest.length < value.size ? rest : [...value, hit.id]);
      } else if (!value.has(hit.id)) this.select([hit.id]);
      return this.moveGesture(hit.id, input);
    }
    const { start, end } = this.network.segments.find(({ id }) => id === hit.id)!;
    const isSelected = this.points.value.has(start) && this.points.value.has(end);
    if (!isSelected) this.select([...(input.shift ? this.points.value : []), start, end]);
    return this.moveGesture(start, input);
  }

  cursorAt(input: PointerInput): string {
    this.pointer = input;
    const tool = this.toolFor(input);
    if (tool !== 'move' || this.isBending) this.controller.invalidate();
    this.isBending = tool === 'bend';
    if (tool === 'pen' || tool === 'pencil' || tool === 'lasso') return 'crosshair';
    if (tool === 'paint') return this.faceUnder(input) ? 'pointer' : 'default';
    return this.hit(input) ? 'pointer' : 'default';
  }

  keyDown(event: KeyInput): boolean {
    const { controller } = this;
    const is = (keys: string) => controller.matches(keys, event);
    const tool = VECTOR_TOOLS.find(({ id, shortcut }) => id !== 'bend' && is(shortcut));
    if (tool) this.choose(tool.id);
    else if (is('Enter')) this.finish();
    else if (is('⌫') || is('⇧⌫')) this.deletePoints(Boolean(event.shiftKey));
    else if (is('⌘A')) this.select(this.network.vertices.map(({ id }) => id));
    else {
      const way = event.metaKey || event.ctrlKey || event.altKey ? undefined : NUDGES[event.key];
      if (!way) return false;
      const step = event.shiftKey ? 10 : 1;
      if (this.points.value.size > 0)
        this.write(
          moveVertices(this.network, this.points.value, { x: way.x * step, y: way.y * step }),
        );
    }
    return true;
  }

  /** Esc ends the line that is being drawn, and the next one ends editing. */
  escape(): boolean {
    if (this.tool.value !== 'pen' || !this.current() || this.network.segments.length === 0) return false;
    this.steps = [];
    this.controller.invalidate();
    return true;
  }

  settle(): void {
    if (!this.isNew) this.controller.commands.endGesture();
  }

  /** Undo and other people can remove points that were selected. */
  refresh(): void {
    const known = new Set(this.network.vertices.map(({ id }) => id));
    const { value } = this.points;
    if ([...value].some((id) => !known.has(id))) this.select([...value].filter((id) => known.has(id)));
  }

  end(): void {
    const { commands, store } = this.controller;
    if (!store.getNode(this.nodeId, false)) return commands.endGesture();
    if (this.isNew) return commands.cancelGesture();
    commands.endGesture();
    if (this.network.segments.length === 0) commands.delete([this.nodeId]);
  }

  // ---- Drawing with the pen

  /** Goes on from a point that is there, or from the first one of a new layer. */
  startFrom(vertexId: string, out: Point = ZERO): void {
    this.steps = [{ id: vertexId, out }];
    this.select([vertexId]);
  }

  /** The open end of a line under the pointer, from which the pen can go on. */
  openEndAt(input: Point): string | undefined {
    const hit = this.hit(input, false);
    return hit?.kind === 'vertex' && endsAt(this.network, hit.id).length < 2 ? hit.id : undefined;
  }

  /** The last point of the line that still exists; undo takes them away one by one. */
  private current(): Step | undefined {
    const { network } = this;
    return [...this.steps].reverse().find(({ id }) => vertexById(network, id));
  }

  penGesture(input: PointerInput): Gesture {
    const { commands } = this.controller;
    let placed: { start: Start; id: string; into?: SegmentEnd; closes: boolean } | undefined;
    const place = () => {
      if (this.isNew && this.network.segments.length === 0) {
        this.isNew = false;
        commands.endGesture();
      }
      commands.beginGesture();
      placed = this.placePoint(input);
    };
    return {
      cursor: 'crosshair',
      move: (at) => {
        if (!placed) place();
        const { start, id, into, closes } = placed!;
        const vertex = vertexById(start.network, id)!;
        const from = applyMatrix(start.toWorld, vertex);
        const pointer = this.controller.camera.screenToWorld(at);
        const to = at.shift ? snapAngle(from, pointer, 45) : pointer;
        const out = this.vector(start, from, to);
        if (!closes) {
          const step = this.steps.find((each) => each.id === id);
          if (step) step.out = out;
        }
        if (!into) return this.controller.invalidate();
        const mirroring = at.alt ? 'NONE' : 'ANGLE_AND_LENGTH';
        // With Alt only the handle for the next segment moves.
        const incoming = at.alt && !closes ? handleOf(into) : { x: -out.x, y: -out.y };
        const bent = setHandle(start.network, into, incoming, mirroring);
        this.writeFrom(start, changeVertices(bent, new Set([id]), { mirroring }));
      },
      click: () => {
        place();
        commands.endGesture();
      },
      drop: () => commands.endGesture(),
      cancel: () => commands.cancelGesture(),
    };
  }

  /** Adds the point under the pointer and joins it with the line, if there is one. */
  private placePoint(input: PointerInput) {
    const from = this.current();
    const hit = this.hit(input, false);
    let { network } = this;
    const finish = (id: string, segmentId?: string, closes = true) => {
      if (closes) this.steps = [];
      else this.steps = [...this.steps.slice(0, from ? this.steps.indexOf(from) + 1 : 0), { id, out: ZERO }];
      this.select([id]);
      const start = this.start();
      const segment = start.network.segments.find((each) => each.id === segmentId);
      const into = segment && { segment, side: 'End' as const };
      return { start, id, closes, ...(into ? { into } : {}) };
    };
    if (hit?.kind === 'vertex') {
      if (!from) {
        this.startFrom(hit.id, this.continued(hit.id));
        return { start: this.start(), id: hit.id, closes: false };
      }
      if (hit.id === from.id) {
        // A click on the last point turns it into a corner.
        from.out = ZERO;
        this.select([hit.id]);
        return { start: this.start(), id: hit.id, closes: false };
      }
      const segmentId = newId();
      const isPlain = !from.out.x && !from.out.y;
      const isThere = endsAt(network, hit.id).some(
        ({ segment, side }) => (side === 'Start' ? segment.end : segment.start) === from.id,
      );
      if (!(isPlain && isThere && network.segments.length === 1)) {
        const tangentEnd = this.continued(hit.id);
        network = connect(network, from.id, hit.id, { tangentStart: from.out, tangentEnd, id: segmentId });
        this.write(network, true);
      }
      return finish(hit.id, segmentId);
    }
    if (hit?.kind === 'segment') {
      const id = newId();
      network = splitSegment(network, hit.id, hit.t, id);
      const segmentId = newId();
      if (from) network = connect(network, from.id, id, { tangentStart: from.out, id: segmentId });
      this.write(network, true);
      return finish(id, from && segmentId);
    }
    const [id, segmentId] = [newId(), newId()];
    network = addVertex(network, this.freePlace(input, from), id);
    if (from) network = connect(network, from.id, id, { tangentStart: from.out, id: segmentId });
    this.write(network, true);
    return finish(id, from && segmentId, false);
  }

  /** The handle that leads on smoothly from the end of a curve. */
  private continued(vertexId: string): Point {
    const { network } = this;
    const ends = endsAt(network, vertexId);
    const first = this.steps.find(({ id }) => id === vertexId);
    if (first && ends.length < 2 && (first.out.x || first.out.y))
      return { x: -first.out.x, y: -first.out.y };
    const { mirroring } = vertexById(network, vertexId)!;
    if (ends.length !== 1 || !mirroring || mirroring === 'NONE') return ZERO;
    const { x, y } = handleOf(ends[0]!);
    return x || y ? { x: -x, y: -y } : ZERO;
  }

  /** A place for a new point: whole numbers in the world, and with Shift at a round angle. */
  private freePlace(input: PointerInput, from?: Step): Point {
    const { toWorld, network } = this.start();
    const pointer = this.controller.camera.screenToWorld(input);
    let at = { x: Math.round(pointer.x), y: Math.round(pointer.y) };
    const last = from && vertexById(network, from.id);
    if (last && input.shift) at = snapAngle(applyMatrix(toWorld, last), at, 45);
    return applyMatrix(invertMatrix(toWorld), at);
  }

  // ---- Other tools

  private moveGesture(lead: string, input: PointerInput): Gesture {
    const { camera } = this.controller;
    const start = this.start();
    const pressed = camera.screenToWorld(input);
    const from = applyMatrix(start.toWorld, vertexById(start.network, lead)!);
    const ids = this.points.value;
    return this.changing((at) => {
      const pointer = camera.screenToWorld(at);
      let by = { x: pointer.x - pressed.x, y: pointer.y - pressed.y };
      if (at.shift) by = Math.abs(by.x) >= Math.abs(by.y) ? { x: by.x, y: 0 } : { x: 0, y: by.y };
      const to = {
        x: by.x ? Math.round(from.x + by.x) : from.x,
        y: by.y ? Math.round(from.y + by.y) : from.y,
      };
      this.writeFrom(start, moveVertices(start.network, ids, this.vector(start, from, to)));
    });
  }

  private handleGesture(end: SegmentEnd): Gesture {
    const start = this.start();
    const vertexId = end.side === 'Start' ? end.segment.start : end.segment.end;
    const from = applyMatrix(start.toWorld, vertexById(start.network, vertexId)!);
    const mirroring = mirroringOf(start.network, vertexId);
    return this.changing((at) => {
      const pointer = this.controller.camera.screenToWorld(at);
      const to = at.shift ? snapAngle(from, pointer, 45) : pointer;
      const network = setHandle(start.network, end, this.vector(start, from, to), at.alt ? 'NONE' : mirroring);
      this.writeFrom(
        start,
        at.alt ? changeVertices(network, new Set([vertexId]), { mirroring: 'NONE' }) : network,
      );
    });
  }

  /** Bending a point: dragging pulls handles out of it, a click switches corner and curve. */
  private pullGesture(vertexId: string): Gesture {
    const start = this.start();
    const vertex = vertexById(start.network, vertexId)!;
    const from = applyMatrix(start.toWorld, vertex);
    const ends = endsAt(start.network, vertexId);
    this.select([vertexId]);
    let pulled: SegmentEnd | undefined;
    const gesture = this.changing((at) => {
      const out = this.vector(start, from, this.controller.camera.screenToWorld(at));
      // The handle under the pointer belongs to the neighbour that lies in that direction.
      pulled ??= ends
        .map((end) => {
          const other = vertexById(
            start.network,
            end.side === 'Start' ? end.segment.end : end.segment.start,
          )!;
          const [x, y] = [other.x - vertex.x, other.y - vertex.y];
          return { end, likeness: (x * out.x + y * out.y) / (Math.hypot(x, y) || 1) };
        })
        .sort((a, b) => b.likeness - a.likeness)[0]?.end;
      if (!pulled) return;
      const mirrored = changeVertices(start.network, new Set([vertexId]), {
        mirroring: 'ANGLE_AND_LENGTH',
        cornerRadius: undefined,
      });
      this.writeFrom(start, setHandle(mirrored, pulled, out, 'ANGLE_AND_LENGTH'));
    });
    return { ...gesture, click: () => this.toggleSmooth(vertexId) };
  }

  private bendGesture(segmentId: string, t: number): Gesture {
    const start = this.start();
    return this.changing((at) => {
      const pointer = this.controller.camera.screenToWorld(at);
      const to = applyMatrix(invertMatrix(start.toWorld), pointer);
      this.writeFrom(start, bendSegment(start.network, segmentId, t, to));
    });
  }

  private selectingGesture(input: PointerInput, isLasso: boolean): Gesture {
    const { controller } = this;
    const kept = input.shift ? [...this.points.value] : [];
    const pick = (outline: Point[]) => {
      const { toWorld, network } = this.start();
      const area = [{ points: outline, closed: true }];
      const inside = network.vertices.filter((vertex) =>
        pointInPolylines(area, applyMatrix(toWorld, vertex)),
      );
      this.select([...kept, ...inside.map(({ id }) => id)]);
    };
    const click = () => this.select(kept);
    if (isLasso) return new SketchGesture(controller, input, { isArea: true, move: pick, click });
    const from = controller.camera.screenToWorld(input);
    const stop = () => {
      controller.marquee = undefined;
    };
    return {
      move: (at) => {
        controller.marquee = rectFromPoints(from, controller.camera.screenToWorld(at));
        pick(rectCorners(controller.marquee));
      },
      click,
      drop: stop,
      cancel: stop,
    };
  }

  private addSketch(points: Point[]): void {
    const drawn = networkFromSketch(points, this.controller.camera.value.zoom);
    if (!drawn) return;
    const { toWorld, network } = this.start();
    const toLayer = invertMatrix(toWorld);
    const place = (point: Point) => applyMatrix(toLayer, point);
    const origin = place(ZERO);
    const turn = (vector: Point) => {
      const { x, y } = place(vector);
      return { x: x - origin.x, y: y - origin.y };
    };
    this.write(
      {
        ...network,
        vertices: [...network.vertices, ...drawn.vertices.map((vertex) => ({ ...vertex, ...place(vertex) }))],
        segments: [
          ...network.segments,
          ...drawn.segments.map((segment) => ({
            ...segment,
            tangentStart: turn(segment.tangentStart),
            tangentEnd: turn(segment.tangentEnd),
          })),
        ],
      },
      true,
    );
    this.select(drawn.vertices.map(({ id }) => id));
  }

  private toggleSmooth(vertexId: string): void {
    const { network } = this;
    this.write(isSmooth(network, vertexId) ? sharpenVertex(network, vertexId) : smoothVertex(network, vertexId));
    this.select([vertexId]);
  }

  private deletePoints(heals: boolean): void {
    const { network } = this;
    const ids = this.points.value;
    if (ids.size === 0) return;
    this.write((heals ? deleteAndHeal : deleteVertices)(network, ids), true);
    this.steps = [];
    if (this.network.segments.length === 0) this.finish();
  }

  /** The paint bucket fills an area or empties it. */
  private toggleFace(input: PointerInput): void {
    const node = this.controller.scene.getNode(this.nodeId);
    const face = this.faceUnder(input);
    if (!node || !face) return;
    const key = face.key.join();
    const isPainted = node.properties.fills.some(({ visible }) => visible);
    const { network } = this;
    // Without a paint nothing was filled, whatever the areas say.
    const next = withFaces(network, (each) =>
      isPainted ? (each.key.join() === key ? !each.filled : each.filled) : each.key.join() === key,
    );
    const { fills } = toolLook('rectangle');
    this.controller.commands.setNetwork(this.nodeId, next, undefined, isPainted ? {} : { fills });
  }

  // ---- Finding things

  private toolFor({ mod }: PointerInput): VectorTool {
    const { value } = this.tool;
    return mod && (value === 'move' || value === 'pen') ? 'bend' : value;
  }

  private faceUnder(input: Point): Face | undefined {
    const { toWorld, network } = this.start();
    return faceAt(network, applyMatrix(invertMatrix(toWorld), this.controller.camera.screenToWorld(input)));
  }

  /** Handles lie on top of points, and points on top of segments. */
  private hit(input: Point, withHandles = true): Hit | undefined {
    const matrix = this.toScreen();
    const { network } = this;
    const away = (point: Point) => {
      const { x, y } = applyMatrix(matrix, point);
      return Math.hypot(x - input.x, y - input.y);
    };
    const closest = <T,>(items: T[], where: (item: T) => Point): T | undefined => {
      const near = items
        .map((item) => ({ item, distance: away(where(item)) }))
        .filter(({ distance }) => distance <= VERTEX_REACH);
      return near.sort((a, b) => a.distance - b.distance)[0]?.item;
    };
    const vertex = closest([...network.vertices], (each) => each);
    if (withHandles) {
      const handle = closest(this.shownHandles(), ({ tip }) => tip);
      // A handle that is still inside its point cannot be told apart from it.
      if (handle && !(vertex && away(vertex) < away(handle.tip)))
        return { kind: 'handle', end: handle.end, vertexId: handle.vertexId };
    }
    if (vertex) return { kind: 'vertex', id: vertex.id };
    const { zoom } = this.controller.camera.value;
    const at = applyMatrix(invertMatrix(matrix), input);
    let best: { id: string; t: number; distance: number } | undefined;
    for (const segment of network.segments) {
      const { t, distance } = nearestOnCubic(curveOf(network, segment), at);
      if (distance * zoom <= SEGMENT_REACH && (!best || distance < best.distance))
        best = { id: segment.id, t, distance };
    }
    return best && { kind: 'segment', id: best.id, t: best.t };
  }

  /** The handles beside the selected points, in the coordinates of the layer. */
  private shownHandles(): { end: SegmentEnd; vertexId: string; from: Point; tip: Point }[] {
    const { network } = this;
    const { value } = this.points;
    return network.segments
      .filter(({ start, end }) => value.has(start) || value.has(end))
      .flatMap((segment) =>
        (['Start', 'End'] as const).flatMap((side) => {
          const end = { segment, side };
          const { x, y } = handleOf(end);
          if (!x && !y) return [];
          const vertexId = side === 'Start' ? segment.start : segment.end;
          const from = vertexById(network, vertexId)!;
          return [{ end, vertexId, from, tip: { x: from.x + x, y: from.y + y } }];
        }),
      );
  }

  // ---- Showing

  overlay(): OverlayItem[] {
    const { controller, network } = this;
    const node = controller.scene.getNode(this.nodeId);
    if (!node) return [];
    const color = controller.palette.selection;
    const [r, g, b] = color;
    const transform = this.toScreen();
    const place = (point: Point) => applyMatrix(transform, point);
    const line = (path: PathData, more: { width?: number; fill?: Rgba } = {}): OverlayItem => ({
      kind: 'path',
      path,
      transform,
      color,
      ...more,
    });
    const items: OverlayItem[] = [];
    const tool = this.pointer ? this.toolFor(this.pointer) : this.tool.value;
    if (tool === 'paint' && this.pointer) {
      const face = this.faceUnder(this.pointer);
      if (face)
        items.push(
          line(
            {
              windingRule: 'EVENODD',
              commands: face.outline.flatMap(({ points }) => polygonPath(points).commands),
            },
            { width: 2, fill: [r, g, b, 0.25] },
          ),
        );
    }
    items.push(line(outlineNetwork(network).strokes));
    const last = this.tool.value === 'pen' ? this.current() : undefined;
    if (last) items.push(...this.preview(last, line, place));
    const stem = (from: Point, tip: Point): OverlayItem[] => [
      { kind: 'outline', points: [place(from), place(tip)], closed: false, color },
      { kind: 'handle', center: place(tip), size: 7, round: true, color },
    ];
    for (const { from, tip } of this.shownHandles()) items.push(...stem(from, tip));
    const lastPoint = last && vertexById(network, last.id);
    if (last && lastPoint && (last.out.x || last.out.y))
      items.push(...stem(lastPoint, { x: lastPoint.x + last.out.x, y: lastPoint.y + last.out.y }));
    for (const vertex of network.vertices) {
      const isSelected = this.points.value.has(vertex.id);
      items.push({
        kind: 'handle',
        center: place(vertex),
        size: 8,
        round: !isSelected,
        color: isSelected ? WHITE : color,
        ...(isSelected ? { fill: color } : {}),
      });
    }
    return items;
  }

  /** The segment that a click would add. */
  private preview(
    { id, out }: Step,
    line: (path: PathData) => OverlayItem,
    place: (point: Point) => Point,
  ): OverlayItem[] {
    const { network, pointer, controller } = this;
    if (!pointer || pointer.mod || controller.gesture) return [];
    const from = vertexById(network, id)!;
    const hit = this.hit(pointer, false);
    let to: Point | undefined;
    if (hit?.kind === 'vertex') to = hit.id === id ? undefined : vertexById(network, hit.id);
    else to = this.freePlace(pointer, { id, out });
    if (!to) return [];
    const curve: Cubic = [from, { x: from.x + out.x, y: from.y + out.y }, to, to];
    const [, one, two] = curve;
    return [
      line({
        windingRule: 'NONZERO',
        commands: [
          { command: 'M', values: [from.x, from.y] },
          { command: 'C', values: [one.x, one.y, two.x, two.y, to.x, to.y] },
        ],
      }),
      {
        kind: 'handle',
        center: place(to),
        size: hit?.kind === 'vertex' ? 12 : 6,
        round: true,
        color: controller.palette.selection,
      },
    ];
  }

  // ---- Changing

  private toScreen(): Matrix {
    this.controller.refresh();
    const node = this.controller.scene.getNode(this.nodeId);
    return multiplyMatrix(toScreen(this.controller), node?.transform ?? [1, 0, 0, 1, 0, 0]);
  }

  private start(): Start {
    this.controller.refresh();
    const node = this.controller.scene.getNode(this.nodeId)!;
    return {
      network: networkOf(node),
      frame: localTransform(node.properties),
      toWorld: node.transform,
    };
  }

  /** A distance in the world, in the coordinates that the layer had at the start. */
  private vector({ toWorld }: Start, from: Point, to: Point): Point {
    const back = invertMatrix(toWorld);
    const [a, b] = [applyMatrix(back, from), applyMatrix(back, to)];
    return { x: b.x - a.x, y: b.y - a.y };
  }

  private changing(work: (input: PointerInput) => void): Gesture {
    const { commands } = this.controller;
    return {
      move: (input) => {
        commands.beginGesture();
        work(input);
      },
      drop: () => commands.endGesture(),
      cancel: () => commands.cancelGesture(),
    };
  }

  /** `isJoined` says that segments were added or removed, which can change the closed areas. */
  private write(network: Network, isJoined = false): void {
    const next = isJoined ? carryFaces(this.network, network) : network;
    this.controller.commands.setNetwork(this.nodeId, next);
  }

  private writeFrom({ frame }: Start, network: Network): void {
    this.controller.commands.setNetwork(this.nodeId, network, frame);
  }
}
