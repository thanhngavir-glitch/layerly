import { Signal } from '@design-studio/editor-engine';
import type { PsdPicture } from '@design-studio/psd-io';

const AT_ONCE = 8;
const ATTEMPTS = 3;

export type LoadProgress = { loaded: number; total: number; failed: number };
type Entry = { promise: Promise<void>; finish: () => void };

/** Loads the pictures of layers, the most useful ones first, and keeps them ready to draw. */
export class PictureStore extends Signal<LoadProgress> {
  private readonly bitmaps = new Map<string, ImageBitmap>();
  /** The files themselves, for exports. The server has them no longer when a file is replaced. */
  private readonly files = new Map<string, Blob>();
  private readonly failed = new Set<string>();
  private readonly running = new Set<string>();
  private readonly waiting = new Map<string, Entry>();
  private readonly abort = new AbortController();
  private order: string[] = [];

  constructor(
    private readonly urlOf: (hash: string) => string,
    pictures: Iterable<PsdPicture>,
    private readonly onLoad: (hash: string) => void,
  ) {
    super({ loaded: 0, total: 0, failed: 0 });
    for (const { hash } of pictures) this.expect(hash);
    this.publish({ loaded: 0, total: this.waiting.size, failed: 0 });
  }

  bitmap(hash: string): ImageBitmap | undefined {
    return this.bitmaps.get(hash);
  }

  /** Also true for one that could not be loaded, so that nobody waits for it. */
  isSettled(hash: string): boolean {
    return this.bitmaps.has(hash) || this.failed.has(hash);
  }

  /** Loads these next, in this order, instead of what was asked for before. */
  prefer(hashes: Iterable<string>): void {
    this.order = [...hashes].filter((hash) => this.waiting.has(hash) && !this.running.has(hash));
    this.next();
  }

  /** Resolves when all of them are there or have failed. */
  async load(pictures: readonly PsdPicture[]): Promise<void> {
    const missing = pictures.filter(({ hash }) => !this.isSettled(hash));
    if (missing.length === 0) return;
    this.order = [...missing.map(({ hash }) => hash), ...this.order];
    this.next();
    await Promise.all(missing.map(({ hash }) => this.waiting.get(hash)?.promise));
  }

  /** The file itself, which is there already when it was shown before. */
  async read({ hash }: Pick<PsdPicture, 'hash'>, signal?: AbortSignal): Promise<Uint8Array> {
    const file = this.files.get(hash);
    if (file) return new Uint8Array(await file.arrayBuffer());
    const response = await fetch(this.urlOf(hash), { signal });
    if (!response.ok) throw new Error('A layer could not be loaded.');
    return new Uint8Array(await response.arrayBuffer());
  }

  retry(): void {
    const again = [...this.failed];
    this.failed.clear();
    for (const hash of again) this.expect(hash);
    this.report();
    this.prefer([...again, ...this.order]);
  }

  dispose(): void {
    this.abort.abort();
    for (const { finish } of this.waiting.values()) finish();
    this.waiting.clear();
    for (const bitmap of this.bitmaps.values()) bitmap.close();
    this.bitmaps.clear();
    this.files.clear();
  }

  private expect(hash: string): void {
    if (this.waiting.has(hash)) return;
    let finish = () => {};
    const promise = new Promise<void>((resolve) => (finish = resolve));
    this.waiting.set(hash, { promise, finish });
  }

  private report(): void {
    const { total } = this.value;
    this.publish({ loaded: this.bitmaps.size, total, failed: this.failed.size });
  }

  private next(): void {
    while (this.running.size < AT_ONCE && this.order.length > 0) {
      const hash = this.order.shift()!;
      if (this.waiting.has(hash) && !this.running.has(hash)) void this.fetch(hash);
    }
  }

  private async fetch(hash: string): Promise<void> {
    const { signal } = this.abort;
    this.running.add(hash);
    let bitmap: ImageBitmap | undefined;
    for (let attempt = 1; !bitmap && attempt <= ATTEMPTS && !signal.aborted; attempt += 1) {
      try {
        const response = await fetch(this.urlOf(hash), { signal });
        if (!response.ok) throw new Error(`Status ${response.status}`);
        const file = await response.blob();
        bitmap = await createImageBitmap(file, {
          premultiplyAlpha: 'premultiply',
          colorSpaceConversion: 'none',
        });
        this.files.set(hash, file);
      } catch {
        if (attempt < ATTEMPTS && !signal.aborted)
          await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }
    this.running.delete(hash);
    if (signal.aborted) return bitmap?.close();
    if (bitmap) this.bitmaps.set(hash, bitmap);
    else this.failed.add(hash);
    this.waiting.get(hash)?.finish();
    this.waiting.delete(hash);
    this.report();
    if (bitmap) this.onLoad(hash);
    this.next();
  }
}
