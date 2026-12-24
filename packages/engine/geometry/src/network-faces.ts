import {
  cubicAt,
  cubicVelocity,
  flattenCubic,
  FLATTEN_STEPS,
  lengthOf,
  minus,
  plus,
  splitCubic,
  straightCubic,
  type Cubic,
} from './bezier.js';
import type { PathCommand, PathData, Point, Rect } from './index.js';
import { pointInPolylines, type Polyline } from './path.js';
import {
  curveOf,
  endsAt,
  isStraight,
  newId,
  vertexById,
  type Network,
  type NetworkRegion,
} from './vector-network.js';

/** A piece of a segment that touches others only at its ends. */
type Edge = { segmentId?: string; from: string; to: string; curve: Cubic; straight: boolean; points: Point[] };
/** An edge in one direction. The area on its left is `face`. */
type Half = { edge: Edge; isForward: boolean; twin: Half; next: Half; angle: number; ring: number };
/** A walk around an area. Areas have a positive size, the outer side of a part a negative one. */
type Ring = { halves: Half[]; points: Point[]; area: number; part: number };
export type Face = {
  /** The segments around the outside, which is how the area is recognised later. */
  key: string[];
  outline: Polyline[];
  filled: boolean;
};
type Plan = { rings: Ring[]; faces: (Face | undefined)[]; halves: Half[]; around: (number | undefined)[] };
export type NetworkOutline = {
  /** Around the filled areas, or around all of them when none is filled. */
  area: PathData;
  isFilled: boolean;
  strokes: PathData;
  /** Whether every segment has the area on exactly one side, so a stroke can be inside of it. */
  hasSides: boolean;
};

const AREA_EPSILON = 1e-6;
const plans = new WeakMap<Network, Plan>();

/** The closed areas of a network, also those that arise where segments cross. */
export function facesOf(network: Network): Face[] {
  return planOf(network).faces.filter((face) => face !== undefined);
}

export function faceAt(network: Network, point: Point): Face | undefined {
  return facesOf(network).find((face) => pointInPolylines(face.outline, point, 'EVENODD'));
}

/** What there is to paint and to pick. */
export function outlineNetwork(network: Network): NetworkOutline {
  const plan = planOf(network);
  const isFilled = plan.faces.some((face) => face?.filled);
  const isInside = (ring: number): boolean => {
    const own = plan.rings[ring]!.area > AREA_EPSILON ? ring : plan.around[ring];
    const face = own === undefined ? undefined : plan.faces[own];
    return Boolean(face && (face.filled || !isFilled));
  };
  const border = new Set(plan.halves.filter((half) => isInside(half.ring) && !isInside(half.twin.ring)));
  const loops: Half[][] = [];
  const left = new Set(border);
  for (const start of border) {
    if (!left.has(start)) continue;
    const loop: Half[] = [];
    for (let half = start; left.has(half); ) {
      left.delete(half);
      loop.push(half);
      half = half.next;
      while (!border.has(half)) half = half.twin.next;
    }
    loops.push(loop);
  }
  const bordered = new Set([...border].map(({ edge }) => edge));
  const { edges, hasBridges } = roundedEdges(network);
  return {
    area: { windingRule: 'NONZERO', commands: loops.flatMap((loop) => closedLoop(loop)) },
    isFilled,
    strokes: { windingRule: 'NONZERO', commands: trails(edges) },
    hasSides:
      !hasBridges && loops.length > 0 && plan.halves.every(({ edge }) => bordered.has(edge)),
  };
}

/** Remembers which areas are not filled. The others need no entry. */
export function withFaces(network: Network, isFilled: (face: Face) => boolean): Network {
  const regions = facesOf(network)
    .filter((face) => !isFilled(face))
    .map((face): NetworkRegion => ({
      id: newId(),
      windingRule: 'NONZERO',
      loops: [face.key],
      filled: false,
    }));
  return { ...network, regions };
}

/** After adding or removing segments, areas look like what was in their place before. */
export function carryFaces(before: Network, after: Network): Network {
  if (before.regions.length === 0) return after;
  const kept = new Map(facesOf(before).map((face) => [face.key.join(), face.filled]));
  return withFaces(after, (face) => {
    const same = kept.get(face.key.join());
    if (same !== undefined) return same;
    const inside = pointInside(face.outline);
    return (inside && faceAt(before, inside)?.filled) ?? true;
  });
}

// ---- Finding areas

function planOf(network: Network): Plan {
  let plan = plans.get(network);
  if (!plan) {
    plan = makePlan(network);
    plans.set(network, plan);
  }
  return plan;
}

function makePlan(network: Network): Plan {
  const { edges } = roundedEdges(network);
  const pieces = withoutBridges(splitAtCrossings(edges));
  const halves = connectHalves(pieces);
  const parts = partsOf(pieces);
  const rings: Ring[] = [];
  for (const start of halves) {
    if (start.ring >= 0) continue;
    const ring: Ring = { halves: [], points: [], area: 0, part: parts.get(start.edge.from)! };
    for (let half = start; half.ring < 0; half = half.next) {
      half.ring = rings.length;
      ring.halves.push(half);
      const points = half.isForward ? half.edge.points : [...half.edge.points].reverse();
      ring.points.push(...points.slice(0, -1));
    }
    ring.area = areaOf(ring.points);
    rings.push(ring);
  }
  const lines = rings.map(({ points }): Polyline => ({ points, closed: true }));
  // Each separate part lies in the smallest area that surrounds it.
  const around = rings.map((ring): number | undefined => {
    if (ring.area > AREA_EPSILON) return undefined;
    let best: number | undefined;
    rings.forEach((other, index) => {
      if (other.part === ring.part || other.area <= AREA_EPSILON) return;
      if (best !== undefined && rings[best]!.area <= other.area) return;
      if (pointInPolylines([lines[index]!], ring.points[0]!)) best = index;
    });
    return best;
  });
  const unfilled = new Set(
    network.regions.filter(({ filled }) => !filled).map(({ loops }) => [...loops.flat()].sort().join()),
  );
  const faces = rings.map((ring, index): Face | undefined => {
    if (ring.area <= AREA_EPSILON) return undefined;
    const ids = ring.halves.map(({ edge }) => edge.segmentId).filter((id) => id !== undefined);
    const key = [...new Set(ids)].sort();
    const holes = lines.filter((_, at) => around[at] === index);
    return { key, outline: [lines[index]!, ...holes], filled: !unfilled.has(key.join()) };
  });
  return { rings, faces, halves, around };
}

/** The segments as they are painted, with rounded corners cut off. */
function roundedEdges(network: Network): { edges: Edge[]; hasBridges: boolean } {
  const curves = new Map(network.segments.map((segment) => [segment.id, curveOf(network, segment)]));
  const ends = new Map(network.segments.map(({ id, start, end }) => [id, { start, end }]));
  const corners: Edge[] = [];
  // Each side gives at most half of its length to a corner, so two corners never overlap.
  const lengths = new Map([...curves].map(([id, curve]) => [id, lengthOf(minus(curve[3], curve[0]))]));
  for (const { id, cornerRadius } of network.vertices) {
    if (!cornerRadius) continue;
    const both = endsAt(network, id);
    const [a, b] = both;
    if (both.length !== 2 || !isStraight(a!.segment) || !isStraight(b!.segment)) continue;
    const vertex = vertexById(network, id)!;
    const [toA, toB] = both.map(({ segment, side }) => {
      const other = vertexById(network, side === 'Start' ? segment.end : segment.start)!;
      const away = minus(other, vertex);
      const length = lengthOf(away) || 1;
      return { x: away.x / length, y: away.y / length };
    }) as [Point, Point];
    const between = Math.acos(Math.max(-1, Math.min(1, toA.x * toB.x + toA.y * toB.y)));
    if (between < 1e-3 || between > Math.PI - 1e-3) continue;
    const reach = Math.min(
      cornerRadius / Math.tan(between / 2),
      lengths.get(a!.segment.id)! / 2,
      lengths.get(b!.segment.id)! / 2,
    );
    const radius = reach * Math.tan(between / 2);
    const handle = (4 / 3) * Math.tan((Math.PI - between) / 4) * radius;
    const [from, to] = [plus(vertex, toA, reach), plus(vertex, toB, reach)];
    both.forEach(({ segment, side }, index) => {
      const cut = curves.get(segment.id)!;
      const place = index === 0 ? from : to;
      curves.set(
        segment.id,
        side === 'Start' ? straightCubic(place, cut[3]) : straightCubic(cut[0], place),
      );
      ends.get(segment.id)![side === 'Start' ? 'start' : 'end'] = `${id}/${index}`;
    });
    const curve: Cubic = [from, plus(from, toA, -handle), plus(to, toB, -handle), to];
    corners.push(edgeOf({ from: `${id}/0`, to: `${id}/1`, curve, straight: false }));
  }
  const edges = [
    ...network.segments.map((segment) =>
      edgeOf({
        segmentId: segment.id,
        from: ends.get(segment.id)!.start,
        to: ends.get(segment.id)!.end,
        curve: curves.get(segment.id)!,
        straight: isStraight(segment),
      }),
    ),
    ...corners,
  ];
  return { edges, hasBridges: withoutBridges(edges).length < edges.length };
}

function edgeOf(edge: Omit<Edge, 'points'>): Edge {
  const steps = edge.straight ? 1 : FLATTEN_STEPS;
  return { ...edge, points: flattenCubic(edge.curve, steps) };
}

function splitAtCrossings(edges: Edge[]): Edge[] {
  const cuts = new Map<Edge, { t: number; vertex: string }[]>(edges.map((edge) => [edge, []]));
  const boxes = edges.map(({ points }) => boxOf(points));
  let count = 0;
  edges.forEach((a, first) => {
    for (let second = first; second < edges.length; second += 1) {
      const b = edges[second]!;
      if (a === b ? a.straight : !overlaps(boxes[first]!, boxes[second]!)) continue;
      for (const [t, s] of crossings(a, b)) {
        const vertex = `x${(count += 1)}`;
        cuts.get(a)!.push({ t, vertex });
        cuts.get(b)!.push({ t: s, vertex });
      }
    }
  });
  if (count === 0) return edges;
  return edges.flatMap((edge) => {
    const places = cuts.get(edge)!.sort((a, b) => a.t - b.t);
    if (places.length === 0) return [edge];
    let [rest, from, start] = [edge.curve, edge.from, 0];
    const pieces: Edge[] = [];
    for (const { t, vertex } of places) {
      const [before, after] = splitCubic(rest, (t - start) / (1 - start));
      pieces.push(edgeOf({ ...edge, from, to: vertex, curve: before }));
      [rest, from, start] = [after, vertex, t];
    }
    return [...pieces, edgeOf({ ...edge, from, curve: rest })];
  });
}

const END = 1e-3;

/** Where two edges cross between their ends, as places on both. */
function crossings(a: Edge, b: Edge): [number, number][] {
  const found: [number, number][] = [];
  const [stepsA, stepsB] = [a.points.length - 1, b.points.length - 1];
  for (let i = 0; i < stepsA; i += 1)
    for (let j = a === b ? i + 2 : 0; j < stepsB; j += 1) {
      const hit = lineCrossing(a.points[i]!, a.points[i + 1]!, b.points[j]!, b.points[j + 1]!);
      if (!hit) continue;
      const [t, s] = refineCrossing(a.curve, b.curve, (i + hit[0]) / stepsA, (j + hit[1]) / stepsB);
      if (t < END || s < END || t > 1 - END || s > 1 - END) continue;
      if (found.some(([u, v]) => Math.abs(u - t) < END && Math.abs(v - s) < END)) continue;
      found.push([t, s]);
    }
  return found;
}

function lineCrossing(a: Point, b: Point, c: Point, d: Point): [number, number] | undefined {
  const [ab, cd, ac] = [minus(b, a), minus(d, c), minus(c, a)];
  const turn = ab.x * cd.y - ab.y * cd.x;
  if (Math.abs(turn) < 1e-12) return undefined;
  const t = (ac.x * cd.y - ac.y * cd.x) / turn;
  const s = (ac.x * ab.y - ac.y * ab.x) / turn;
  return t >= 0 && t <= 1 && s >= 0 && s <= 1 ? [t, s] : undefined;
}

/** The short lines that stand in for a curve cross close to where the curves do. */
function refineCrossing(a: Cubic, b: Cubic, t: number, s: number): [number, number] {
  let best: [number, number] = [t, s];
  for (let round = 0; round < 4; round += 1) {
    const gap = minus(cubicAt(b, best[1]), cubicAt(a, best[0]));
    const [u, v] = [cubicVelocity(a, best[0]), cubicVelocity(b, best[1])];
    const turn = u.x * v.y - u.y * v.x;
    if (Math.abs(turn) < 1e-9) break;
    const next: [number, number] = [
      best[0] + (gap.x * v.y - gap.y * v.x) / turn,
      best[1] + (gap.x * u.y - gap.y * u.x) / turn,
    ];
    if (Math.abs(next[0] - t) > 0.1 || Math.abs(next[1] - s) > 0.1) break;
    best = next;
  }
  return best;
}

function adjacency(edges: readonly Edge[]): Map<string, { edge: Edge; to: string }[]> {
  const result = new Map<string, { edge: Edge; to: string }[]>();
  const add = (from: string, edge: Edge, to: string) => {
    const list = result.get(from);
    if (list) list.push({ edge, to });
    else result.set(from, [{ edge, to }]);
  };
  for (const edge of edges) {
    add(edge.from, edge, edge.to);
    if (edge.from !== edge.to) add(edge.to, edge, edge.from);
  }
  return result;
}

/** Leaves out loose ends and connections between closed parts, which surround nothing. */
function withoutBridges(edges: Edge[]): Edge[] {
  const neighbours = adjacency(edges);
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const bridges = new Set<Edge>();
  for (const root of neighbours.keys()) {
    if (order.has(root)) continue;
    // A drawing can be longer than the call stack is deep, so this keeps its own stack.
    const stack: { at: string; via?: Edge; next: number }[] = [{ at: root, next: 0 }];
    order.set(root, order.size);
    low.set(root, order.get(root)!);
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const step = neighbours.get(top.at)![top.next];
      top.next += 1;
      if (!step) {
        stack.pop();
        const parent = stack.at(-1);
        if (!parent) continue;
        low.set(parent.at, Math.min(low.get(parent.at)!, low.get(top.at)!));
        if (low.get(top.at)! > order.get(parent.at)!) bridges.add(top.via!);
      } else if (step.edge === top.via) continue;
      else if (order.has(step.to)) low.set(top.at, Math.min(low.get(top.at)!, order.get(step.to)!));
      else {
        order.set(step.to, order.size);
        low.set(step.to, order.get(step.to)!);
        stack.push({ at: step.to, via: step.edge, next: 0 });
      }
    }
  }
  return edges.filter((edge) => !bridges.has(edge));
}

function partsOf(edges: readonly Edge[]): Map<string, number> {
  const neighbours = adjacency(edges);
  const parts = new Map<string, number>();
  let count = 0;
  for (const root of neighbours.keys()) {
    if (parts.has(root)) continue;
    const open = [root];
    parts.set(root, count);
    while (open.length > 0)
      for (const { to } of neighbours.get(open.pop()!)!)
        if (!parts.has(to)) {
          parts.set(to, count);
          open.push(to);
        }
    count += 1;
  }
  return parts;
}

/** Links each direction of an edge to the one that follows it around the same area. */
function connectHalves(edges: readonly Edge[]): Half[] {
  const leaving = new Map<string, Half[]>();
  const halves = edges.flatMap((edge) => {
    const pair = [true, false].map(
      (isForward) => ({ edge, isForward, angle: 0, ring: -1 }) as unknown as Half,
    ) as [Half, Half];
    pair[0].twin = pair[1];
    pair[1].twin = pair[0];
    for (const half of pair) {
      const from = half.isForward ? edge.from : edge.to;
      leaving.set(from, [...(leaving.get(from) ?? []), half]);
    }
    return pair;
  });
  for (const around of leaving.values()) {
    // Curves can leave in the same direction, so compare them a little away from the point.
    const reach = Math.min(...around.map(({ edge }) => sizeOf(edge))) / 8;
    for (const half of around) half.angle = departure(half, reach);
    around.sort((a, b) => a.angle - b.angle);
    around.forEach((half, index) => {
      half.twin.next = around[(index - 1 + around.length) % around.length]!;
    });
  }
  return halves;
}

function sizeOf({ points }: Edge): number {
  const { width, height } = boxOf(points);
  return Math.max(width, height);
}

function departure({ edge, isForward }: Half, reach: number): number {
  const points = isForward ? edge.points : [...edge.points].reverse();
  const origin = points[0]!;
  let previous = origin;
  for (const point of points.slice(1)) {
    const [near, far] = [lengthOf(minus(previous, origin)), lengthOf(minus(point, origin))];
    if (far >= reach && far > near) {
      const at = plus(previous, minus(point, previous), Math.max(0, reach - near) / (far - near));
      return Math.atan2(at.y - origin.y, at.x - origin.x);
    }
    previous = point;
  }
  return Math.atan2(previous.y - origin.y, previous.x - origin.x);
}

// ---- Paths

function drawEdge({ straight, curve }: Edge, isForward: boolean): PathCommand {
  const [, one, two, end] = isForward ? curve : ([...curve].reverse() as Cubic);
  return straight
    ? { command: 'L', values: [end.x, end.y] }
    : { command: 'C', values: [one.x, one.y, two.x, two.y, end.x, end.y] };
}

function closedLoop(loop: readonly Half[]): PathCommand[] {
  const { edge, isForward } = loop[0]!;
  const start = isForward ? edge.curve[0] : edge.curve[3];
  const commands = loop.map((half) => drawEdge(half.edge, half.isForward));
  // Closing the path draws the last straight line.
  if (commands.at(-1)!.command === 'L') commands.pop();
  return [{ command: 'M', values: [start.x, start.y] }, ...commands, { command: 'Z', values: [] }];
}

/** Covers every edge once with as few lines as possible, so that corners are joined well. */
function trails(edges: readonly Edge[]): PathCommand[] {
  const neighbours = adjacency(edges);
  const left = new Set(edges);
  const commands: PathCommand[] = [];
  const degree = (id: string) =>
    neighbours.get(id)!.reduce((sum, { edge }) => sum + (edge.from === edge.to ? 2 : 1), 0);
  const follow = (start: string) => {
    const trail: PathCommand[] = [];
    let at = start;
    let heading: Point | undefined;
    let first: Point | undefined;
    for (;;) {
      const options = neighbours.get(at)!.filter(({ edge }) => left.has(edge));
      if (options.length === 0) break;
      const directions = options.map(({ edge }) => leavingFrom(edge, at));
      let pick = 0;
      if (heading && options.length > 1)
        directions.forEach((direction, index) => {
          const straightness = (way: Point) => way.x * heading!.x + way.y * heading!.y;
          if (straightness(direction) > straightness(directions[pick]!)) pick = index;
        });
      const { edge, to } = options[pick]!;
      const isForward = edge.from === at;
      left.delete(edge);
      first ??= isForward ? edge.curve[0] : edge.curve[3];
      trail.push(drawEdge(edge, isForward));
      const back = leavingFrom(edge, to, isForward);
      heading = { x: -back.x, y: -back.y };
      at = to;
    }
    if (!first) return;
    commands.push({ command: 'M', values: [first.x, first.y] }, ...trail);
    if (at === start && trail.length > 0) {
      if (trail.at(-1)!.command === 'L') commands.pop();
      commands.push({ command: 'Z', values: [] });
    }
  };
  for (const id of neighbours.keys()) if (degree(id) % 2 === 1) follow(id);
  for (const id of neighbours.keys()) follow(id);
  return commands;
}

/** The direction in which an edge leaves one of its ends. */
function leavingFrom({ from, curve }: Edge, vertex: string, fromEnd = from !== vertex): Point {
  const [a, b, c, d] = fromEnd ? ([...curve].reverse() as Cubic) : curve;
  const way = [b, c, d].map((point) => minus(point, a)).find((each) => lengthOf(each) > 1e-6);
  const length = way ? lengthOf(way) : 1;
  return way ? { x: way.x / length, y: way.y / length } : { x: 1, y: 0 };
}

// ---- Measuring

function areaOf(points: readonly Point[]): number {
  let sum = 0;
  points.forEach((a, index) => {
    const b = points[(index + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  });
  return sum / 2;
}

function boxOf(points: readonly Point[]): Rect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Like `intersectsRect`, but boxes without a width or height count too. */
function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}

/** Some point well within an area, even when the area has holes or bends around others. */
function pointInside(outline: readonly Polyline[]): Point | undefined {
  const { y: top, height } = boxOf(outline[0]!.points);
  let best: { at: Point; room: number } | undefined;
  for (const part of [0.5, 0.31, 0.73, 0.12, 0.89]) {
    const y = top + height * part;
    const xs: number[] = [];
    for (const { points } of outline)
      points.forEach((a, index) => {
        const b = points[(index + 1) % points.length]!;
        if (a.y <= y !== b.y <= y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      });
    xs.sort((a, b) => a - b);
    for (let index = 0; index + 1 < xs.length; index += 2) {
      const room = xs[index + 1]! - xs[index]!;
      if (!best || room > best.room) best = { at: { x: xs[index]! + room / 2, y }, room };
    }
  }
  return best?.at;
}
