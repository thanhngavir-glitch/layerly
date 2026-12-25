import type { DiscussedVersion, PicturePlace, PsdThread } from './reviews-api.js';

export type Size = { width: number; height: number };
/** A thread as a page shows it while one version is on the screen. */
export type ShownThread = {
  thread: PsdThread;
  /** The number of the version it is about, when that is not the one on the screen. */
  other?: number;
  /** Where its pin is. Missing when it is only in the list. */
  pin?: PicturePlace;
  /** It has a place, but in a picture of another size. */
  isResized: boolean;
};

/**
 * Which threads belong to a version on the screen: its own, and what is still to do from the
 * others, since a new version is how people answer. Of versions that came after it nothing is
 * shown, because the person has not seen those yet.
 */
export function shownThreads({
  threads,
  versions,
  number,
  size,
  kept,
}: {
  threads: readonly PsdThread[];
  versions: readonly DiscussedVersion[];
  /** The version on the screen. */
  number: number;
  /** Its picture, as soon as that is known. */
  size?: Size;
  /** Threads that stay although they are resolved, as somebody has them in front of them. */
  kept: ReadonlySet<string>;
}): ShownThread[] {
  const byId = new Map(versions.map((version) => [version.id, version]));
  const shown = threads.flatMap((thread): ShownThread[] => {
    const version = byId.get(thread.versionId);
    if (!version) return [];
    const isOther = version.number !== number;
    // One that was kept from a conflict never was the current one, whatever its number is.
    if (isOther && !version.isConflict && version.number > number) return [];
    if (isOther && thread.resolved && !kept.has(thread.id)) return [];
    const isSameSize =
      !isOther ||
      (size !== undefined &&
        version.size?.width === size.width &&
        version.size.height === size.height);
    const { x, y } = thread;
    const place = x === null || y === null ? undefined : { x, y };
    return [
      {
        thread,
        ...(isOther && { other: version.number }),
        ...(isSameSize && place && { pin: place }),
        isResized: Boolean(place && size && version.size) && !isSameSize,
      },
    ];
  });
  /** The version on the screen comes before the others, whatever their numbers are. */
  const rank = ({ other = Infinity }: ShownThread) => other;
  return shown.sort(
    (a, b) =>
      Number(a.thread.resolved) - Number(b.thread.resolved) ||
      (rank(a) === rank(b) ? 0 : rank(b) - rank(a)) ||
      b.thread.createdAt.localeCompare(a.thread.createdAt),
  );
}

/** What a thread is about, for a list where it stands next to others and for its window. */
export function noteOf({ thread, other, isResized }: ShownThread): string {
  return [
    other !== undefined && `Version ${other}`,
    thread.x === null && 'General comment',
    isResized && 'The picture had another size',
  ]
    .filter(Boolean)
    .join(' · ');
}
