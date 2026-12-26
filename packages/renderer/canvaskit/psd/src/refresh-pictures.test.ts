import { beforeAll, describe, expect, it } from 'vitest';
import { openPsd } from '@design-studio/psd-io/read';
import { makePsd, type MadeLayer } from '@design-studio/psd-io/samples';
import {
  editStructure,
  joined,
  readStructure,
  writeStructure,
  type PsdEdit,
} from '@design-studio/psd-io/save';
import { drawVisible, refreshPictures } from './index.js';
import { loadCanvasKit } from './node.js';

let ck: any;
beforeAll(async () => {
  ck = await loadCanvasKit();
});

const [WIDTH, HEIGHT] = [40, 30];
const box = (id: number, left: number, color: [number, number, number, number], more = {}) => ({
  ...{ id, name: `Layer ${id}`, left, top: 5, right: left + 10, bottom: 15 },
  ...{ paint: color, ...more },
});
const layers: MadeLayer[] = [
  { ...box(1, 0, [240, 240, 240, 255]), top: 0, right: WIDTH, bottom: HEIGHT },
  box(2, 5, [200, 0, 0, 255]),
  box(3, 20, [0, 0, 200, 255], { opacity: 0.5 }),
  box(4, 22, [0, 200, 0, 255], { hidden: true }),
];
const jpeg = async () => new Uint8Array([0xff, 0xd8]);

/** The stored picture is brighter by one than the layers, as if another program had drawn it. */
async function refresh(edits: PsdEdit[]) {
  const drawn = (await drawVisible(ck, readStructure(makePsd(WIDTH, HEIGHT, layers)))).pixels;
  const bytes = makePsd(WIDTH, HEIGHT, layers, {
    composite: (x, y) => {
      const at = (y * WIDTH + x) * 4;
      const [r, g, b] = drawn.data.subarray(at, at + 3);
      return [r! + 1, g! + 1, b! + 1, 255];
    },
  });
  const file = readStructure(bytes);
  editStructure(file, edits);
  const result = await refreshPictures(ck, readStructure(bytes), file, jpeg);
  const after = joined(writeStructure(file));
  const fresh = (await drawVisible(ck, readStructure(after))).pixels;
  const [old, now] = [bytes, after].map((each) => openPsd(each).readComposite()!);
  return { result, old: old!, now: now!, fresh };
}

describe('the stored picture after a change', () => {
  it('shows the layers as they are now, and elsewhere stays as it was', async () => {
    const { result, old, now, fresh } = await refresh([{ type: 'move', id: 2, dx: 0, dy: 12 }]);
    // Ten rows of ten pixels are uncovered, and as many are covered.
    expect(result).toMatchObject({
      ...{ changed: 200, box: { x: 5, y: 5, width: 10, height: 22 }, warnings: [] },
    });
    for (let at = 0; at < now.data.length; at += 4) {
      const [x, y] = [(at / 4) % WIDTH, Math.floor(at / 4 / WIDTH)];
      const isMoved = x >= 5 && x < 15 && ((y >= 5 && y < 15) || (y >= 17 && y < 27));
      const wanted = isMoved ? fresh : old;
      expect([...now.data.subarray(at, at + 4)]).toEqual([...wanted.data.subarray(at, at + 4)]);
    }
  });

  it('does not change with what cannot be seen', async () => {
    const { result, old, now } = await refresh([
      { type: 'move', id: 4, dx: 3, dy: 3 },
      { type: 'rename', id: 2, name: 'Khác' },
    ]);
    expect(result.changed).toBe(0);
    expect(now.data).toEqual(old.data);
  });

  it('loses what was hidden and gets what was shown', async () => {
    const { result, now, fresh } = await refresh([
      { type: 'show', id: 2, visible: false },
      { type: 'show', id: 4, visible: true },
    ]);
    expect(result.changed).toBe(200);
    const at = (8 * WIDTH + 25) * 4;
    expect([...now.data.subarray(at, at + 4)]).toEqual([...fresh.data.subarray(at, at + 4)]);
    expect([...now.data.subarray(at, at + 3)]).toEqual([0, 200, 0]);
  });
});
