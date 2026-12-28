import { Signal } from '@design-studio/editor-engine';
import type { EffectLook } from '@design-studio/effects';

/** After the page was hidden or busy, effects go on where they were instead of jumping ahead. */
const LONGEST_STEP_MS = 250;

/** Whether effects run on this page, and for how long. Everybody decides that for themselves. */
export class Playback {
  readonly isOn: Signal<boolean>;
  /** In seconds, since everything started from the beginning. */
  private time = 0;
  private last?: number;

  constructor(isOn: boolean) {
    this.isOn = new Signal(isOn);
  }

  /**
   * Goes on to `now`, which is what the browser says when it draws. Returns the time, or nothing
   * while effects are off.
   */
  advance(now: number): number | undefined {
    if (!this.isOn.value) return undefined;
    if (this.last !== undefined)
      this.time += Math.min(LONGEST_STEP_MS, Math.max(0, now - this.last)) / 1000;
    this.last = now;
    return this.time;
  }

  /** Effects always start from the beginning when they are switched on. */
  toggle(): void {
    this.restart();
    this.isOn.publish(!this.isOn.value);
  }

  restart(): void {
    this.time = 0;
    this.last = undefined;
  }
}

/** Somebody who asked their system for less movement starts with effects switched off. */
export const startsOn = (): boolean =>
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * How long an effect has been running, in its own seconds. Undefined while it still waits. While
 * effects are off, all of them show how they start, whatever their delay.
 */
export function ownTime(
  time: number | undefined,
  { delay, speed }: EffectLook,
): number | undefined {
  if (time === undefined) return 0;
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
