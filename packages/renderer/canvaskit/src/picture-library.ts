import type { PictureAlpha } from '@design-studio/renderer-api';
import { makeAlphaMap } from './alpha-map.js';

/** `width` and `height` are those of the stored picture. `source` may be smaller to save memory. */
export type LoadedPicture = {
  source: CanvasImageSource & { width: number; height: number; close?(): void };
  width: number;
  height: number;
};
export type PictureLoader = (hash: string) => Promise<LoadedPicture>;
type Picture = { image: any; width: number; height: number };
type Entry = { picture?: Picture; alpha?: PictureAlpha; loading?: Promise<void>; attempts: number; timer?: ReturnType<typeof setTimeout> };

/** Pictures that nothing on the page uses are dropped once all of them take up more than this. */
const MEMORY_LIMIT = 384 * 1024 * 1024;
const MAX_RETRY_DELAY = 30_000;
const READY_TIMEOUT = 15_000;

function bytesOf({ image }: Picture): number {
  return image.width() * image.height() * 4;
}

/** Decoded pictures by hash. One that cannot be loaded is tried again later. */
export class PictureLibrary {
  private readonly entries = new Map<string, Entry>();
  private disposed = false;

  constructor(
    private readonly ck: any,
    private readonly load: PictureLoader,
    private readonly onLoaded: (hash: string) => void,
  ) {}

  /** The picture if it is here. Otherwise it starts loading and `onLoaded` tells when to ask again. */
  get(hash: string): Picture | undefined {
    const entry = this.entries.get(hash);
    if (!entry) this.start(hash, { attempts: 0 });
    return entry?.picture;
  }

  /** Where a picture can be seen, if it is here. Asking does not load it. */
  alphaOf(hash: string): PictureAlpha | undefined {
    return this.entries.get(hash)?.alpha;
  }

  /** Waits for these pictures, but not forever and not for a second attempt. */
  ready(hashes: Iterable<string>): Promise<void> | undefined {
    const waiting = [...hashes].map((hash) => {
      this.get(hash);
      return this.entries.get(hash)?.loading;
    });
    if (!waiting.some(Boolean)) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, READY_TIMEOUT)));
    const all = Promise.all(waiting).then(() => undefined);
    return Promise.race([all, timeout]).finally(() => clearTimeout(timer));
  }

  trim(used: ReadonlySet<string>): void {
    let total = 0;
    for (const { picture } of this.entries.values())
      if (picture) total += bytesOf(picture);
    for (const [hash, { picture }] of this.entries) {
      if (total <= MEMORY_LIMIT) return;
      if (!picture || used.has(hash)) continue;
      total -= bytesOf(picture);
      picture.image.delete();
      this.entries.delete(hash);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const { picture, timer } of this.entries.values()) {
      picture?.image.delete();
      clearTimeout(timer);
    }
    this.entries.clear();
  }

  private start(hash: string, entry: Entry): void {
    this.entries.set(hash, entry);
    entry.attempts += 1;
    entry.loading = this.load(hash)
      .then(({ source, width, height }) => {
        if (this.disposed) return;
        const plain = this.ck.MakeImageFromCanvasImageSource(source);
        source.close?.();
        const image = plain.makeCopyWithDefaultMipmaps();
        plain.delete();
        entry.picture = { image, width, height };
        entry.alpha = makeAlphaMap(this.ck, image, { width, height });
        this.onLoaded(hash);
      })
      .catch(() => {
        if (this.disposed) return;
        const delay = Math.min(MAX_RETRY_DELAY, 1000 * 2 ** entry.attempts);
        entry.timer = setTimeout(() => this.start(hash, entry), delay);
      })
      .finally(() => (entry.loading = undefined));
  }
}
