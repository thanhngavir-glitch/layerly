import { DEFAULT_LOOK } from '@design-studio/effects';
import { expect, it } from 'vitest';
import { boundsOf, tidyDegrees, toDocument, toEffect } from './geometry.js';
import { ownTime, placeIn, Playback } from './playback.js';

it('goes on where it was after a pause or a long time without pictures', () => {
  const playback = new Playback(true);
  expect(playback.advance(1000)).toBe(0);
  expect(playback.advance(1100)).toBeCloseTo(0.1);
  playback.toggle();
  expect(playback.advance(9000)).toBeCloseTo(0.1);
  playback.toggle();
  expect(playback.advance(9100)).toBeCloseTo(0.1);
  expect(playback.advance(99_000)).toBeCloseTo(0.35);
  playback.restart();
  expect(playback.advance(99_100)).toBe(0);
});

it('waits once, then plays at its own speed', () => {
  const look = { ...DEFAULT_LOOK, delay: 2, speed: 3 };
  expect([0, 1, 2.5].map((time) => ownTime(time, look))).toEqual([0, undefined, 1.5]);
  expect(placeIn(2.5, 1, true)).toEqual({ at: 0.5, isOver: false });
  expect(placeIn(2.5, 1, false)).toEqual({ at: 1, isOver: true });
});

it('finds its way between an effect and the document', () => {
  const look = { x: 100, y: 50, scale: 2, rotation: 90 };
  const there = toDocument(look, { x: 10, y: 0 });
  expect([there.x, there.y].map(Math.round)).toEqual([100, 70]);
  const back = toEffect(look, there);
  expect([back.x, back.y].map(Math.round)).toEqual([10, 0]);
  const { width, height } = boundsOf(look, { x: -10, y: -5, width: 20, height: 10 });
  expect([width, height].map(Math.round)).toEqual([20, 40]);
  expect([-190, 180, 540, 0.001].map(tidyDegrees)).toEqual([170, 180, 180, 0]);
});
