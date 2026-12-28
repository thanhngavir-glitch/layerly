import type { AnimationFrame } from '@design-studio/effects';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Animation, DecodedFrame } from './animation.js';
import { FramePlayer } from './frame-player.js';

type Frame = Omit<AnimationFrame, 'duration' | 'still'>;
/** Remembers which frames are on it since it was emptied. */
let drawn: number[] = [];
const context = {
  clearRect: (_x: number, _y: number, width: number) => width === 10 && (drawn = []),
  drawImage: ({ index }: { index: number }) => drawn.push(index),
  getImageData: () => ({}),
  putImageData: () => undefined,
};
let decoded: number[];
let open: number;
let most: number;

beforeEach(() => {
  [drawn, decoded, open, most] = [[], [], 0, 0];
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext = () => context;
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function animation(count: number, isWhole: (index: number) => boolean, side = 10): Animation {
  const frames: Frame[] = Array.from({ length: count }, () => ({
    ...{ x: 0, y: 0, width: 5, height: 5, isBlended: true, dispose: 'keep' as const },
  }));
  return {
    ...{ width: side, height: side, count, frames, isWhole },
    keptFrame: () => undefined,
    keep: () => undefined,
    adopt: () => false,
    decode: async (index: number) => {
      decoded.push(index);
      most = Math.max(most, (open += 1));
      const bitmap = { index, close: () => (open -= 1) };
      return { ...frames[index]!, bitmap } as unknown as DecodedFrame;
    },
  } as unknown as Animation;
}
const tick = () => new Promise((resolve) => setTimeout(resolve));

it('draws every change in its order and starts from the beginning again', async () => {
  const player = new FramePlayer(
    animation(4, (index) => index === 0),
    () => undefined,
  );
  for (const index of [0, 0, 1, 2, 3]) {
    player.show(index, true);
    await tick();
  }
  player.show(3, true);
  expect(drawn).toEqual([0, 1, 2, 3]);
  player.show(1, true);
  expect(drawn).toEqual([0, 1]);
});

it('leaves out what can be left out when it is late', async () => {
  const player = new FramePlayer(
    animation(40, (index) => index % 10 === 0),
    () => undefined,
  );
  player.show(0, true);
  await tick();
  player.show(33, true);
  await tick();
  player.show(33, true);
  expect(drawn).toEqual([30, 31, 32, 33]);
  expect(decoded.filter((index) => index > 5 && index < 30)).toEqual([]);
});

it('never has more than a few frames, and only two of large ones', async () => {
  for (const [side, limit] of [
    [10, 6],
    [2000, 2],
  ] as const) {
    [open, most] = [0, 0];
    const player = new FramePlayer(
      animation(300, () => true, side),
      () => undefined,
    );
    for (let index = 0; index < 300; index += 1) {
      player.show(index, true);
      await tick();
    }
    expect(most).toBeLessThanOrEqual(limit);
    player.dispose();
    await tick();
    expect(open).toBe(0);
  }
});

it('gives up on files that cannot be read', async () => {
  const broken = { ...animation(3, () => true), decode: () => Promise.reject(new Error('no')) };
  const player = new FramePlayer(broken as unknown as Animation, () => undefined);
  for (let round = 0; round < 5; round += 1) {
    player.show(0, true);
    await tick();
  }
  expect(player.isBroken).toBe(true);
});
