import {
  cubicAt,
  cubicBounds,
  lengthOf,
  lerp,
  minus,
  nearestOnCubic,
  plus,
  splitCubic,
  straightCubic,
  type Cubic,
} from './bezier.js';
import { unionRects, type PathData, type Point, type Rect } from './index.js';

export type Mirroring = 'NONE' | 'ANGLE' | 'ANGLE_AND_LENGTH';
export type NetworkVertex = Point & {
  id: string;
  /** Without one it follows from how the handles lie. */
  mirroring?: Mirroring | undefined;
  /** Rounds the corner between two straight segments. */
  cornerRadius?: number | undefined;
};
/** The tangents are the handles at each end, relative to their vertex. */
export type NetworkSegment = {
  id: string;
  start: string;
  end: string;
  tangentStart: Point;
  tangentEnd: Point;
};
/** What is known about a closed area, which is recognised by the segments around it. */
export type NetworkRegion = {
  id: string;
  windingRule: 'NONZERO' | 'EVENODD';
  loops: string[][];
  filled: boolean;
};
/** Points joined by lines and curves. Unlike in a path, any number of them can meet in a point. */
export type Network = {
  vertices: NetworkVertex[];
  segments: NetworkSegment[];
  regions: NetworkRegion[];
};
/** One end of a segment. */
export type SegmentEnd = { segment: NetworkSegment; side: 'Start' | 'End' };

const ZERO: Point = { x: 0, y: 0 };
const isZero = ({ x, y }: Point) => Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6;

export function newId(): string {
  return crypto.randomUUID().slice(0, 8);
}

export function emptyNetwork(): Network {
  return { vertices: [], segments: [], regions: [] };
}

export function vertexById(network: Network, id: string): NetworkVertex | undefined {
  return network.vertices.find((vertex) => vertex.id === id);
}

export function isStraight({ tangentStart, tangentEnd }: NetworkSegment): boolean {
  return isZero(tangentStart) && isZero(tangentEnd);
}

export function curveOf(network: Network, segment: NetworkSegment): Cubic {
  const start = vertexById(network, segment.start)!;
  const end = vertexById(network, segment.end)!;
  if (isStraight(segment)) return straightCubic(start, end);
  return [
    { x: start.x, y: start.y },
    plus(start, segment.tangentStart),
    plus(end, segment.tangentEnd),
    { x: end.x, y: end.y },
  ];
}

export function endsAt(network: Network, vertexId: string): SegmentEnd[] {
  return network.segments.flatMap((segment): SegmentEnd[] => [
    ...(segment.start === vertexId ? [{ segment, side: 'Start' as const }] : []),
    ...(segment.end === vertexId ? [{ segment, side: 'End' as const }] : []),
  ]);
}

export function handleOf({ segment, side }: SegmentEnd): Point {
  return side === 'Start' ? segment.tangentStart : segment.tangentEnd;
}

export function networkBounds(network: Network): Rect {
  const boxes = [
    ...network.vertices.map(({ x, y }) => ({ x, y, width: 0, height: 0 })),
    ...network.segments
      .filter((segment) => !isStraight(segment))
      .map((segment) => cubicBounds(curveOf(network, segment))),
  ];
  return unionRects(boxes) ?? { x: 0, y: 0, width: 0, height: 0 };
}

/** Applies a change to every point; handles follow the same change without its offset. */
export function mapNetwork(network: Network, change: (point: Point) => Point): Network {
  const origin = change(ZERO);
  const turn = (vector: Point) => (isZero(vector) ? ZERO : minus(change(vector), origin));
  return {
    ...network,
    vertices: network.vertices.map((vertex) => ({ ...vertex, ...change(vertex) })),
    segments: network.segments.map((segment) => ({
      ...segment,
      tangentStart: turn(segment.tangentStart),
      tangentEnd: turn(segment.tangentEnd),
    })),
  };
}

// ---- Editing. Every function returns a new network.

export function moveVertices(network: Network, ids: ReadonlySet<string>, by: Point): Network {
  return {
    ...network,
    vertices: network.vertices.map((vertex) =>
      ids.has(vertex.id) ? { ...vertex, x: vertex.x + by.x, y: vertex.y + by.y } : vertex,
    ),
  };
}

export function changeVertices(
  network: Network,
  ids: ReadonlySet<string>,
  change: Partial<Omit<NetworkVertex, 'id'>>,
): Network {
  return {
    ...network,
    vertices: network.vertices.map((vertex) =>
      ids.has(vertex.id) ? { ...vertex, ...change } : vertex,
    ),
  };
}

export function addVertex(network: Network, at: Point, id = newId()): Network {
  return { ...network, vertices: [...network.vertices, { id, x: at.x, y: at.y }] };
}

export function connect(
  network: Network,
  start: string,
  end: string,
  { tangentStart = ZERO, tangentEnd = ZERO, id = newId() } = {},
): Network {
  return {
    ...network,
    segments: [...network.segments, { id, start, end, tangentStart, tangentEnd }],
  };
}

/** Adds a point on a segment without changing its shape. */
export function splitSegment(network: Network, segmentId: string, t: number, id = newId()): Network {
  const segment = network.segments.find((each) => each.id === segmentId);
  if (!segment) return network;
  const curve = curveOf(network, segment);
  const at = cubicAt(curve, t);
  const secondId = newId();
  let [first, second]: NetworkSegment[] = [
    { ...segment, end: id, tangentEnd: ZERO },
    { ...segment, id: secondId, start: id, tangentStart: ZERO },
  ];
  if (!isStraight(segment)) {
    const [before, after] = splitCubic(curve, t);
    first = {
      ...first!,
      tangentStart: minus(before[1], before[0]),
      tangentEnd: minus(before[2], before[3]),
    };
    second = {
      ...second!,
      tangentStart: minus(after[1], after[0]),
      tangentEnd: minus(after[2], after[3]),
    };
  }
  return {
    vertices: [...network.vertices, { id, ...at }],
    segments: network.segments.flatMap((each) => (each.id === segmentId ? [first!, second!] : [each])),
    regions: network.regions.map((region) => ({
      ...region,
      loops: region.loops.map((loop) =>
        loop.flatMap((each) => (each === segmentId ? [each, secondId] : [each])),
      ),
    })),
  };
}

/** Removes points with everything that is attached to them. */
export function deleteVertices(network: Network, ids: ReadonlySet<string>): Network {
  const segments = network.segments.filter(({ start, end }) => !ids.has(start) && !ids.has(end));
  const used = new Set(segments.flatMap(({ start, end }) => [start, end]));
  const wasUsed = new Set(network.segments.flatMap(({ start, end }) => [start, end]));
  return {
    ...network,
    // A neighbour that has nothing left to hold on to goes away as well.
    vertices: network.vertices.filter(({ id }) => !ids.has(id) && (used.has(id) || !wasUsed.has(id))),
    segments,
  };
}

/** Removes points and joins their neighbours, so that the outline stays closed. */
export function deleteAndHeal(network: Network, ids: ReadonlySet<string>): Network {
  let result = network;
  for (const id of ids) {
    const ends = endsAt(result, id);
    const [a, b] = ends;
    if (ends.length !== 2 || a!.segment === b!.segment) {
      result = deleteVertices(result, new Set([id]));
      continue;
    }
    const far = ({ segment, side }: SegmentEnd) =>
      side === 'Start'
        ? { vertex: segment.end, tangent: segment.tangentEnd }
        : { vertex: segment.start, tangent: segment.tangentStart };
    const [from, to] = [far(a!), far(b!)];
    const isCurved = !isStraight(a!.segment) || !isStraight(b!.segment);
    const segments = result.segments.filter((each) => each !== a!.segment && each !== b!.segment);
    // Two points that are joined already do not need the same line twice.
    const isDouble =
      from.vertex === to.vertex ||
      (!isCurved &&
        segments.some(({ start, end }) => new Set([start, end, from.vertex, to.vertex]).size === 2));
    result = {
      vertices: result.vertices.filter((vertex) => vertex.id !== id),
      segments: isDouble
        ? segments
        : [
            ...segments,
            {
              id: a!.segment.id,
              start: from.vertex,
              end: to.vertex,
              // The curve now spans both parts, and so do its handles.
              tangentStart: scaled(from.tangent, isCurved ? 2 : 1),
              tangentEnd: scaled(to.tangent, isCurved ? 2 : 1),
            },
          ],
      regions: result.regions.map((region) => ({
        ...region,
        loops: region.loops.map((loop) => loop.filter((each) => each !== b!.segment.id)),
      })),
    };
  }
  return result;
}

function scaled({ x, y }: Point, factor: number): Point {
  return { x: x * factor, y: y * factor };
}

/** How the two handles of a point depend on each other. */
export function mirroringOf(network: Network, vertexId: string): Mirroring {
  const own = vertexById(network, vertexId)?.mirroring;
  if (own) return own;
  const ends = endsAt(network, vertexId);
  if (ends.length !== 2) return 'NONE';
  const [a, b] = ends.map(handleOf) as [Point, Point];
  if (isZero(a) || isZero(b)) return 'NONE';
  const [first, second] = [lengthOf(a), lengthOf(b)];
  const isOpposite = lengthOf(plus(scaled(a, 1 / first), b, 1 / second)) < 0.01;
  if (!isOpposite) return 'NONE';
  return Math.abs(first - second) < 0.01 * first ? 'ANGLE_AND_LENGTH' : 'ANGLE';
}

function withHandles(network: Network, handles: readonly [SegmentEnd, Point][]): Network {
  return {
    ...network,
    segments: network.segments.map((segment) => {
      const own = handles.filter(([end]) => end.segment.id === segment.id);
      if (own.length === 0) return segment;
      return Object.assign(
        { ...segment },
        ...own.map(([{ side }, tangent]) => ({ [`tangent${side}`]: tangent })),
      ) as NetworkSegment;
    }),
  };
}

/** Moves one handle; the opposite one follows as far as the point asks for it. */
export function setHandle(
  network: Network,
  { segment, side }: SegmentEnd,
  tangent: Point,
  mirroring = mirroringOf(network, side === 'Start' ? segment.start : segment.end),
): Network {
  const vertexId = side === 'Start' ? segment.start : segment.end;
  const end = { segment, side };
  const changes: [SegmentEnd, Point][] = [[end, tangent]];
  const others = endsAt(network, vertexId).filter(
    (each) => each.segment.id !== segment.id || each.side !== side,
  );
  if (others.length === 1 && mirroring !== 'NONE' && !isZero(tangent)) {
    const length =
      mirroring === 'ANGLE_AND_LENGTH' ? lengthOf(tangent) : lengthOf(handleOf(others[0]!));
    changes.push([others[0]!, scaled(tangent, -length / lengthOf(tangent))]);
  }
  return withHandles(network, changes);
}

export function setMirroring(network: Network, ids: ReadonlySet<string>, mirroring: Mirroring): Network {
  let result = changeVertices(network, ids, { mirroring });
  if (mirroring === 'NONE') return result;
  for (const id of ids) {
    const longest = endsAt(result, id).sort((a, b) => lengthOf(handleOf(b)) - lengthOf(handleOf(a)))[0];
    if (!longest) continue;
    result = isZero(handleOf(longest))
      ? smoothVertex(result, id, mirroring)
      : setHandle(result, longest, handleOf(longest), mirroring);
  }
  return result;
}

/** Gives a corner handles that lead smoothly from one neighbour to the other. */
export function smoothVertex(
  network: Network,
  id: string,
  mirroring: Mirroring = 'ANGLE_AND_LENGTH',
): Network {
  const vertex = vertexById(network, id)!;
  const ends = endsAt(network, id);
  const away = ends.map(({ segment, side }) =>
    minus(vertexById(network, side === 'Start' ? segment.end : segment.start)!, vertex),
  );
  if (ends.length === 0) return network;
  if (ends.length !== 2)
    return withHandles(
      network,
      ends.map((end, index) => [end, scaled(away[index]!, 1 / 3)]),
    );
  const [a, b] = away as [Point, Point];
  const along = minus(a, b);
  const length = lengthOf(along);
  if (!length) return network;
  const [first, second] = [lengthOf(a) / 3, lengthOf(b) / 3];
  const same = (first + second) / 2;
  const reach = mirroring === 'ANGLE_AND_LENGTH' ? [same, same] : [first, second];
  return withHandles(changeVertices(network, new Set([id]), { mirroring, cornerRadius: undefined }), [
    [ends[0]!, scaled(along, reach[0]! / length)],
    [ends[1]!, scaled(along, -reach[1]! / length)],
  ]);
}

export function sharpenVertex(network: Network, id: string): Network {
  const ends = endsAt(network, id);
  return withHandles(
    changeVertices(network, new Set([id]), { mirroring: 'NONE' }),
    ends.map((end) => [end, ZERO]),
  );
}

export function isSmooth(network: Network, id: string): boolean {
  return endsAt(network, id).some((end) => !isZero(handleOf(end)));
}

/** Pulls the place at `t` of a segment to a point by changing both handles. */
export function bendSegment(network: Network, segmentId: string, t: number, to: Point): Network {
  const segment = network.segments.find(({ id }) => id === segmentId);
  if (!segment) return network;
  const curve = curveOf(network, segment);
  const place = Math.max(0.1, Math.min(0.9, t));
  const s = 1 - place;
  const [near, far] = [3 * s * s * place, 3 * s * place * place];
  const pull = minus(to, cubicAt(curve, place));
  const total = near * near + far * far;
  const [first, second] = [
    plus(minus(curve[1], curve[0]), pull, near / total),
    plus(minus(curve[2], curve[3]), pull, far / total),
  ];
  const ends = new Set([segment.start, segment.end]);
  // The points beside the segment keep their other handles, so they are no longer mirrored.
  return withHandles(changeVertices(network, ends, { mirroring: 'NONE' }), [
    [{ segment, side: 'Start' }, first],
    [{ segment, side: 'End' }, second],
  ]);
}

export function nearestSegment(
  network: Network,
  point: Point,
): { id: string; t: number; distance: number } | undefined {
  let best: { id: string; t: number; distance: number } | undefined;
  for (const segment of network.segments) {
    const { t, distance } = nearestOnCubic(curveOf(network, segment), point);
    if (!best || distance < best.distance) best = { id: segment.id, t, distance };
  }
  return best;
}

// ---- Other forms

/** The points and curves of a path. Ends that lie on each other become one point. */
export function networkFromPath(path: PathData): Network {
  const network = emptyNetwork();
  const { vertices, segments } = network;
  let [first, last]: (NetworkVertex | undefined)[] = [];
  const add = (at: Point): NetworkVertex => {
    const vertex = { id: `v${vertices.length}`, x: at.x, y: at.y };
    vertices.push(vertex);
    return vertex;
  };
  const isSame = (a: Point, b: Point) => lengthOf(minus(a, b)) < 1e-3;
  const join = (from: NetworkVertex, to: NetworkVertex, tangentStart = ZERO, tangentEnd = ZERO) =>
    segments.push({ id: `s${segments.length}`, start: from.id, end: to.id, tangentStart, tangentEnd });
  path.commands.forEach(({ command, values }, index) => {
    const at = (offset: number): Point => ({ x: values[offset]!, y: values[offset + 1]! });
    if (command === 'M') return void (first = last = add(at(0)));
    if (!first || !last) return;
    if (command === 'Z') {
      if (last !== first) join(last, first);
      last = first;
      return;
    }
    const end = at(values.length - 2);
    if (command === 'L' && isSame(end, last)) return;
    // The last curve of a closed outline ends where the outline began.
    const closes = path.commands[index + 1]?.command === 'Z' && isSame(end, first);
    const next = closes ? first : add(end);
    if (command === 'L') join(last, next);
    else {
      const [one, two] =
        command === 'C' ? [at(0), at(2)] : [lerp(last, at(0), 2 / 3), lerp(end, at(0), 2 / 3)];
      join(last, next, minus(one, last), minus(two, end));
    }
    last = next;
  });
  return network;
}

export function networkFromCurves(curves: readonly Cubic[], closed = false): Network {
  const network = emptyNetwork();
  if (curves.length === 0) return network;
  const starts = curves.map(([start]) => ({ id: newId(), x: start.x, y: start.y }));
  const end = curves.at(-1)![3];
  const last = closed ? starts[0]! : { id: newId(), x: end.x, y: end.y };
  network.vertices = closed ? starts : [...starts, last];
  network.segments = curves.map((curve, index) => ({
    id: newId(),
    start: starts[index]!.id,
    end: (starts[index + 1] ?? last).id,
    tangentStart: minus(curve[1], curve[0]),
    tangentEnd: minus(curve[2], curve[3]),
  }));
  return network;
}
