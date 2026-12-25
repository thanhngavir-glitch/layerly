import { beforeAll, expect, it } from 'vitest';
import { toDesignNodes, type DesignTarget, type PsdNode, type Rect } from '@design-studio/psd-io';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { composeArea, toImage } from './index.js';
import { loadCanvasKit } from './node.js';
import { drawDesign } from './test-design.js';

let ck: any;
beforeAll(async () => {
  ck = await loadCanvasKit();
});

const AREA: Rect = { x: 0, y: 0, width: 24, height: 24 };
const BLENDS = ['multiply', 'screen', 'difference'];

/** The same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

/** Documents with everything that can go wrong when pictures are merged. */
function makeDocument(seed: number) {
  const random = randomFrom(seed * 7919 + 1);
  const chance = (percent: number) => random(100) < percent;
  const images = new Map<string, any>();
  const paint = (frame: Rect, rgba: () => number[]) => {
    const hash = String(images.size);
    const data = new Uint8ClampedArray(frame.width * frame.height * 4);
    const color = rgba();
    for (let index = 0; index < data.length; index += 4) data.set(color, index);
    images.set(hash, toImage(ck, { width: frame.width, height: frame.height, data }));
    return { ...frame, hash, bytes: 1 };
  };
  const makeBox = () => ({
    x: random(16),
    y: random(16),
    width: 2 + random(12),
    height: 2 + random(12),
  });
  const makeAll = (depth: number): PsdNode[] =>
    Array.from({ length: 2 + random(4) }, (_, index) => {
      const look = {
        visible: !chance(12),
        clipped: index > 0 && chance(20),
        ...(chance(30) && { blend: BLENDS[random(BLENDS.length)]! }),
      };
      if (depth < 2 && chance(35)) {
        const children = makeAll(depth + 1);
        const frames = children.map(({ frame }) => frame);
        const x = Math.min(...frames.map((each) => each.x));
        const y = Math.min(...frames.map((each) => each.y));
        const right = Math.max(...frames.map((each) => each.x + each.width));
        const bottom = Math.max(...frames.map((each) => each.y + each.height));
        const mask = chance(25) && {
          outside: random(2),
          picture: paint(makeBox(), () => [255, 255, 255, 128 * random(2)]),
        };
        return group('group', children, {
          ...look,
          frame: { x, y, width: right - x, height: bottom - y },
          opacity: chance(25) ? 0.5 : 1,
          ...(mask && { mask }),
        });
      }
      const frame = makeBox();
      const alpha = chance(30) ? 128 : 255;
      const picture = paint(frame, () => [random(256), random(256), random(256), alpha]);
      return layer('layer', { ...look, frame, picture });
    });
  return { nodes: makeAll(0), images };
}

const targets: [string, DesignTarget][] = [
  ['nothing but pictures', { blends: new Set(), masks: false, clipping: false }],
  ['one blend mode', { blends: new Set(['multiply']), masks: false, clipping: false }],
];

it.each(targets)('looks the same in an editor with %s', (_, target) => {
  let merged = 0;
  for (let seed = 0; seed < 400; seed += 1) {
    const { nodes, images } = makeDocument(seed);
    const image = ({ hash }: { hash: string }) => images.get(hash);
    const isVisible = ({ visible }: PsdNode) => visible;
    const design = toDesignNodes(nodes, { target });
    merged += design.notes.length;
    const actual = drawDesign(ck, design.nodes, AREA, image);
    const expected = composeArea(ck, nodes, AREA, { image, isVisible });
    let worst = 0;
    // With alpha, since the colors of nearly transparent pixels do not matter.
    for (let at = 0; at < actual.data.length; at += 4) {
      const [a, b] = [actual.data[at + 3]!, expected?.data[at + 3] ?? 0];
      worst = Math.max(worst, Math.abs(a - b));
      for (let channel = 0; channel < 3; channel += 1) {
        const [c, d] = [actual.data[at + channel]!, expected?.data[at + channel] ?? 0];
        worst = Math.max(worst, Math.abs((c * a - d * b) / 255));
      }
    }
    for (const each of images.values()) each.delete();
    expect(worst, `document ${seed}`).toBeLessThan(6);
  }
  expect(merged).toBeGreaterThan(400);
});
