import { Signal } from '@design-studio/editor-engine';
import type { EffectLook } from '@design-studio/effects';

/** After the page was hidden or busy, effects go on where they were instead of jumping ahead. */
const LONGEST_STEP_MS = 250;

/** The clock of all effects on the page. */
export class Playback {
  readonly isPlaying: Signal<boolean>;
  /** In seconds, since everything started from the beginning. */
  private time = 0;
  private last?: number;

  constructor(isPlaying: boolean) {
    this.isPlaying = new Signal(isPlaying);
  }

  /** Goes on to `now`, which is what the browser says when it draws. Returns the time. */
  advance(now: number): number {
    if (this.isPlaying.value && this.last !== undefined)
      this.time += Math.min(LONGEST_STEP_MS, Math.max(0, now - this.last)) / 1000;
    this.last = now;
    return this.time;
  }

  toggle(): void {
    this.last = undefined;
    this.isPlaying.publish(!this.isPlaying.value);
  }

  restart(): void {
    this.time = 0;
    this.last = undefined;
  }
}

/** Somebody who asked their system for less movement starts with everything standing still. */
export const startsPlaying = (): boolean =>
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * How long an effect has been running, in its own seconds. Undefined while it still waits. At the
 * very beginning everything shows how it starts, so that a page that stands still is not empty.
 */
export function ownTime(time: number, { delay, speed }: EffectLook): number | undefined {
  if (time === 0) return 0;
  return time < delay ? undefined : (time - delay) * speed;
}

/** The place within something of this length, and whether nothing comes after it. */
export function placeIn(
  time: number,
  length: number,
  isLoop: boolean,
): { at: number; isOver: boolean } {
  if (length <= 0) return { at: 0, isOver: true };
  if (isLoop) return { at: time % length, isOver: false };
  return { at: Math.min(time, length), isOver: time >= length };
}
