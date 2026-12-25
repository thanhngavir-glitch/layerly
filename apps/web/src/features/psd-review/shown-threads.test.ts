import { describe, expect, it } from 'vitest';
import type { DiscussedVersion, PsdThread } from './reviews-api.js';
import { noteOf, shownThreads } from './shown-threads.js';

const SIZE = { width: 400, height: 300 };
const version = (number: number, more: Partial<DiscussedVersion> = {}): DiscussedVersion => ({
  ...{ id: `v${number}`, number, isConflict: false, size: SIZE },
  ...more,
});
let minute = 0;
/** Every thread is newer than the ones before. */
const thread = (id: string, number: number, more: Partial<PsdThread> = {}): PsdThread => ({
  ...{ id, versionId: `v${number}`, x: 0.25, y: 0.5, resolved: false, comments: [] },
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, (minute += 1))).toISOString(),
  ...more,
});
const show = (threads: PsdThread[], more: Partial<Parameters<typeof shownThreads>[0]> = {}) =>
  shownThreads({
    ...{ threads, versions: [version(3), version(2), version(1)], number: 3, size: SIZE },
    kept: new Set<string>(),
    ...more,
  });
const ids = (shown: ReturnType<typeof show>) => shown.map((each) => each.thread.id);

describe('comments next to a version on the screen', () => {
  it('are all of its own, and those of earlier versions that are not resolved', () => {
    const shown = show([
      thread('old', 1),
      thread('old and done', 1, { resolved: true }),
      thread('own', 3),
      thread('own and done', 3, { resolved: true }),
    ]);
    expect(ids(shown)).toEqual(['own', 'old', 'own and done']);
    expect(shown.map(({ other }) => other)).toEqual([undefined, 1, undefined]);
    expect(shown.every(({ pin }) => pin?.x === 0.25 && pin.y === 0.5)).toBe(true);
    expect(shown.map(noteOf)).toEqual(['', 'Version 1', '']);
  });

  it('come by version and then the newest first', () => {
    const threads = [
      thread('a', 2),
      thread('b', 1),
      thread('c', 3),
      thread('d', 2),
      thread('e', 3),
    ];
    expect(ids(show(threads))).toEqual(['e', 'c', 'd', 'a', 'b']);
  });

  it('stay when they are resolved in front of somebody', () => {
    const done = thread('done', 2, { resolved: true });
    expect(show([done])).toEqual([]);
    expect(show([done], { kept: new Set(['done']) })).toMatchObject([
      { other: 2, pin: { x: 0.25, y: 0.5 } },
    ]);
  });

  it('are only in the list when the picture had another size', () => {
    const versions = [version(3), version(2, { size: { width: 400, height: 301 } })];
    const [resized] = show([thread('a', 2)], { versions });
    expect(resized).toMatchObject({ isResized: true });
    expect(resized).not.toHaveProperty('pin');
    expect(noteOf(resized!)).toBe('Version 2 · The picture had another size');
    // The size of its own picture does not have to be known.
    const own = show([thread('b', 3)], { versions: [version(3, { size: null })] });
    expect(own).toMatchObject([{ isResized: false, pin: { x: 0.25 } }]);
  });

  it('claim nothing about a size that nobody knows', () => {
    for (const more of [{ versions: [version(2, { size: null })] }, { size: undefined }]) {
      const [unknown] = show([thread('a', 2)], more);
      expect(unknown).toMatchObject({ isResized: false });
      expect(unknown).not.toHaveProperty('pin');
    }
  });

  it('have no pin when they are about the whole picture', () => {
    const [general] = show([thread('a', 1, { x: null, y: null })]);
    expect(general).toMatchObject({ isResized: false });
    expect(general).not.toHaveProperty('pin');
    expect(noteOf(general!)).toBe('Version 1 · General comment');
  });

  it('leave out versions that came after it, but not one that was kept from a conflict', () => {
    const versions = [version(5), version(4, { isConflict: true }), version(3)];
    const threads = [thread('newer', 5), thread('conflict', 4), thread('own', 3)];
    expect(ids(show(threads, { versions }))).toEqual(['own', 'conflict']);
    // A version that is not in the list any more took its threads along.
    expect(show([thread('gone', 1)], { versions })).toEqual([]);
  });
});
