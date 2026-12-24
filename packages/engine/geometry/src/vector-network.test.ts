import { describe, expect, it } from 'vitest';
import {
  applyMatrix,
  bendSegment,
  carryFaces,
  connect,
  cubicAt,
  curveOf,
  deleteAndHeal,
  deleteVertices,
  emptyNetwork,
  faceAt,
  facesOf,
  fitCurves,
  flattenPath,
  isSmooth,
  mapNetwork,
  mirroringOf,
  nearestOnCubic,
  networkBounds,
  networkFromCurves,
  networkFromPath,
  outlineNetwork,
  pointInPolylines,
  rotateMatrix,
  setHandle,
  sharpenVertex,
  smoothVertex,
  splitSegment,
  withFaces,
  type Network,
  type PathData,
  type Point,
} from './index.js';

type At = [number, number];
/** Points by name, and the lines between them as pairs of names. */
function network(points: Record<string, At>, lines: string[]): Network {
  let result: Network = {
    ...emptyNetwork(),
    vertices: Object.entries(points).map(([id, [x, y]]) => ({ id, x, y })),
  };
  for (const line of lines) result = connect(result, line[0]!, line[1]!, { id: line });
  return result;
}
const square = (size = 100) =>
  network({ a: [0, 0], b: [size, 0], c: [size, size], d: [0, size] }, ['ab', 'bc', 'cd', 'da']);
const covers = (path: PathData, [x, y]: At) => pointInPolylines(flattenPath(path), { x, y }, path.windingRule);
const count = (path: PathData, command: string) =>
  path.commands.filter((each) => each.command === command).length;
const sizes = (value: Network) => [value.vertices.length, value.segments.length];

describe('closed areas', () => {
  it('finds none in an open line and one in a closed one', () => {
    const open = network({ a: [0, 0], b: [100, 0], c: [100, 100] }, ['ab', 'bc']);
    expect(facesOf(open)).toHaveLength(0);
    expect(outlineNetwork(open)).toMatchObject({ isFilled: false, hasSides: false });
    expect(outlineNetwork(open).area.commands).toHaveLength(0);
    const { area, isFilled, hasSides } = outlineNetwork(square());
    expect([isFilled, hasSides]).toEqual([true, true]);
    expect(covers(area, [50, 50])).toBe(true);
    expect(covers(area, [150, 50])).toBe(false);
  });

  it('separates the two halves of an eight, with and without a point in the middle', () => {
    const points = { a: [0, 0], b: [100, 100], c: [100, 0], d: [0, 100] } as Record<string, At>;
    const crossing = network(points, ['ab', 'bc', 'cd', 'da']);
    const joined = network({ ...points, m: [50, 50] }, ['am', 'mb', 'bc', 'cm', 'md', 'da']);
    for (const eight of [crossing, joined]) {
      expect(facesOf(eight)).toHaveLength(2);
      const { area } = outlineNetwork(eight);
      expect([covers(area, [10, 50]), covers(area, [90, 50])]).toEqual([true, true]);
      expect([covers(area, [50, 10]), covers(area, [50, 90])]).toEqual([false, false]);
    }
  });

  it('fills a loop inside another one until its hole is emptied', () => {
    const inner = { e: [30, 30], f: [70, 30], g: [70, 70], h: [30, 70] } as Record<string, At>;
    const outer = square();
    const both: Network = {
      ...outer,
      vertices: [...outer.vertices, ...network(inner, []).vertices],
      segments: [...outer.segments, ...network(inner, ['ef', 'fg', 'gh', 'he']).segments],
    };
    expect(facesOf(both)).toHaveLength(2);
    expect(covers(outlineNetwork(both).area, [50, 50])).toBe(true);
    const hole = faceAt(both, { x: 50, y: 50 })!;
    const ring = withFaces(both, (face) => face.key.join() !== hole.key.join());
    const { area, hasSides } = outlineNetwork(ring);
    expect(covers(area, [50, 50])).toBe(false);
    expect(covers(area, [10, 50])).toBe(true);
    expect(hasSides).toBe(true);
    expect(faceAt(ring, { x: 50, y: 50 })?.filled).toBe(false);
  });

  it('ignores loose ends and lines between closed parts', () => {
    const value = network(
      { a: [0, 0], b: [100, 0], c: [50, 80], d: [200, 0], e: [300, 0], f: [250, 80], g: [0, -50] },
      ['ab', 'bc', 'ca', 'bd', 'de', 'ef', 'fd', 'ag'],
    );
    expect(facesOf(value)).toHaveLength(2);
    const { area, strokes, hasSides } = outlineNetwork(value);
    expect(hasSides).toBe(false);
    expect(count(area, 'M')).toBe(2);
    expect(covers(area, [150, 0])).toBe(false);
    // Every line is part of the stroke exactly once.
    expect(count(strokes, 'L') + count(strokes, 'Z')).toBe(value.segments.length);
  });

  it('handles points where three and more lines meet', () => {
    const wheel = network(
      { a: [0, 0], b: [100, 0], c: [100, 100], d: [0, 100], m: [50, 50] },
      ['ab', 'bc', 'cd', 'da', 'am', 'bm', 'cm', 'dm'],
    );
    expect(facesOf(wheel)).toHaveLength(4);
    const top = faceAt(wheel, { x: 50, y: 20 })!;
    const { area, hasSides } = outlineNetwork(withFaces(wheel, (face) => face.key.join() !== top.key.join()));
    expect(covers(area, [50, 20])).toBe(false);
    expect([covers(area, [20, 50]), covers(area, [80, 50]), covers(area, [50, 80])]).toEqual([true, true, true]);
    expect(count(area, 'M')).toBe(1);
    expect(hasSides).toBe(false);
  });

  it('tells curves apart that leave a point in the same direction', () => {
    let leaf = network({ a: [0, 0], b: [100, 0] }, []);
    for (const [id, bend] of [['one', 10], ['two', 40], ['three', 80]] as const)
      leaf = connect(leaf, 'a', 'b', { id, tangentStart: { x: 50, y: 0 }, tangentEnd: { x: 0, y: bend } });
    expect(facesOf(leaf).map(({ key }) => key.join()).sort()).toEqual(['one,two', 'three,two']);
  });

  it('keeps areas empty when they are divided, and forgets nothing when a point is added', () => {
    const empty = withFaces(square(), () => false);
    const split = splitSegment(empty, 'ab', 0.5, 'm');
    expect(facesOf(split).map(({ filled }) => filled)).toEqual([false]);
    const divided = carryFaces(split, connect(split, 'm', 'd'));
    expect(facesOf(divided).map(({ filled }) => filled)).toEqual([false, false]);
    expect(facesOf(carryFaces(square(), connect(square(), 'a', 'c'))).every(({ filled }) => filled)).toBe(true);
  });

  it('finds the right total area for random drawings', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 40; round += 1) {
      const ids = [...'abcdefgh'];
      const points = Object.fromEntries(ids.map((id) => [id, [random() * 100, random() * 100] as At]));
      const lines = [...new Set(Array.from({ length: 12 }, () => {
        const from = Math.floor(random() * 8);
        return [from, (from + 1 + Math.floor(random() * 7)) % 8].sort().map((at) => ids[at]).join('');
      }))];
      const value = network(points, lines);
      const { area } = outlineNetwork(value);
      const faces = facesOf(value);
      for (let probe = 0; probe < 30; probe += 1) {
        const at: Point = { x: random() * 100, y: random() * 100 };
        const holding = faces.filter((face) => pointInPolylines(face.outline, at, 'EVENODD'));
        expect(holding.length).toBeLessThanOrEqual(1);
        expect(covers(area, [at.x, at.y])).toBe(holding.length === 1);
      }
    }
  });
});

describe('editing a network', () => {
  it('adds a point on a curve without changing its shape', () => {
    const value = connect(network({ a: [0, 0], b: [100, 0] }, []), 'a', 'b', {
      id: 'ab', tangentStart: { x: 20, y: 60 }, tangentEnd: { x: -10, y: 40 },
    });
    const before = curveOf(value, value.segments[0]!);
    const after = splitSegment(value, 'ab', 0.3, 'm');
    expect(sizes(after)).toEqual([3, 2]);
    for (const { distance } of [0.1, 0.3, 0.6, 0.9].map((t) => {
      const point = cubicAt(before, t);
      return after.segments.map((each) => nearestOnCubic(curveOf(after, each), point)).sort((a, b) => a.distance - b.distance)[0]!;
    }))
      expect(distance).toBeLessThan(0.01);
    expect(mirroringOf(after, 'm')).toBe('ANGLE');
  });

  it('opens an outline when a point is deleted, and closes the gap when it is healed', () => {
    const opened = deleteVertices(square(), new Set(['b']));
    expect(sizes(opened)).toEqual([3, 2]);
    expect(facesOf(opened)).toHaveLength(0);
    const healed = deleteAndHeal(square(), new Set(['b']));
    expect(sizes(healed)).toEqual([3, 3]);
    expect(facesOf(healed)).toHaveLength(1);
    expect(sizes(deleteVertices(network({ a: [0, 0], b: [1, 1] }, ['ab']), new Set(['a'])))).toEqual([0, 0]);
  });

  it('turns a corner into a curve and back, and mirrors handles', () => {
    const smooth = smoothVertex(square(), 'b');
    expect([isSmooth(smooth, 'b'), mirroringOf(smooth, 'b')]).toEqual([true, 'ANGLE_AND_LENGTH']);
    const ends = { segment: smooth.segments[0]!, side: 'End' as const };
    const pulled = setHandle(smooth, ends, { x: -30, y: 0 });
    expect(pulled.segments[1]!.tangentStart.x).toBeCloseTo(30);
    const free = setHandle(smooth, ends, { x: -30, y: 0 }, 'NONE');
    expect(free.segments[1]!.tangentStart).toEqual(smooth.segments[1]!.tangentStart);
    expect(isSmooth(sharpenVertex(smooth, 'b'), 'b')).toBe(false);
  });

  it('bends a segment through the place it is pulled to', () => {
    const bent = bendSegment(square(), 'ab', 0.4, { x: 40, y: -25 });
    const at = cubicAt(curveOf(bent, bent.segments[0]!), 0.4);
    expect([at.x, at.y]).toEqual([expect.closeTo(40), expect.closeTo(-25)]);
  });

  it('rounds a corner between straight lines, limited by their length', () => {
    const rounded = (cornerRadius: number): Network => ({
      ...square(),
      vertices: square().vertices.map((vertex) => ({ ...vertex, cornerRadius })),
    });
    const { area } = outlineNetwork(rounded(20));
    expect(count(area, 'C')).toBe(4);
    expect([covers(area, [3, 3]), covers(area, [8, 8]), covers(area, [50, 1])]).toEqual([false, true, true]);
    expect(covers(outlineNetwork(rounded(500)).area, [10, 10])).toBe(false);
    expect(networkBounds(rounded(20))).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });

  it('measures curves by their shape, not by their handles', () => {
    const value = connect(network({ a: [0, 0], b: [100, 0] }, []), 'a', 'b', {
      tangentStart: { x: 0, y: 100 }, tangentEnd: { x: 0, y: 100 },
    });
    expect(networkBounds(value)).toEqual({ x: 0, y: 0, width: 100, height: 75 });
    const turned = networkBounds(mapNetwork(value, (point) => applyMatrix(rotateMatrix(Math.PI / 2), point)));
    expect([turned.width, turned.height]).toEqual([expect.closeTo(75), expect.closeTo(100)]);
  });

  it('reads paths, joining the end of a closed outline with its start', () => {
    const circle = networkFromPath({
      windingRule: 'NONZERO',
      commands: [
        { command: 'M', values: [50, 0] },
        { command: 'C', values: [80, 0, 100, 20, 100, 50] },
        { command: 'C', values: [100, 80, 20, 0, 50, 0] },
        { command: 'Z', values: [] },
      ],
    });
    expect(sizes(circle)).toEqual([2, 2]);
    expect(facesOf(circle)).toHaveLength(1);
  });
});

describe('fitting curves', () => {
  it('replaces a line drawn by hand by few curves close to it', () => {
    const drawn = Array.from({ length: 200 }, (_, index) => {
      const x = index * 2;
      return { x, y: 100 + Math.sin(x / 40) * 50 + (index % 3) * 0.4 };
    });
    const curves = fitCurves(drawn, 1.5);
    expect(curves.length).toBeLessThan(12);
    for (const point of drawn)
      expect(Math.min(...curves.map((curve) => nearestOnCubic(curve, point).distance))).toBeLessThan(1.8);
    const line = networkFromCurves(curves);
    expect(sizes(line)).toEqual([curves.length + 1, curves.length]);
    expect(line.vertices.slice(1, -1).every(({ id }) => mirroringOf(line, id) !== 'NONE')).toBe(true);
  });

  it('copes with a dot and with the same place twice', () => {
    expect(fitCurves([{ x: 1, y: 1 }], 1)).toEqual([]);
    expect(fitCurves([{ x: 1, y: 1 }, { x: 1, y: 1 }], 1)).toEqual([]);
    expect(fitCurves([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 9, y: 0 }], 1)).toHaveLength(1);
  });
});
