import { readAnimatedPicture, type AnimationFrame } from '@design-studio/effects';
import { decodePicture } from './decoder.js';
import { effectFileUrl } from './effects-api.js';

export type DecodedFrame = Omit<AnimationFrame, 'duration' | 'still'> & { bitmap: ImageBitmap };

/** Finished frames that all animations of the page may keep together. */
const MOST_KEPT_BYTES = 96 * 1024 * 1024;
/** Larger animations are decoded again in every round. */
const MOST_KEPT_BY_ONE = 24 * 1024 * 1024;
let keptBytes = 0;

/**
 * The frames of an animated picture or of a sequence. Browsers decode them one by one and outside
 * of the page. The same animation is shared by all effects that show it.
 */
export class Animation {
  /** When each frame ends, in seconds, for animations that have times of their own. */
  readonly ends?: readonly number[];
  readonly count: number;
  /** Complete frames, for small animations. After the first round nothing is decoded any more. */
  private readonly kept?: (ImageBitmap | undefined)[];
  private isDisposed = false;

  private constructor(
    readonly width: number,
    readonly height: number,
    /** The change that every frame makes to the one before. */
    readonly frames: readonly Omit<AnimationFrame, 'duration' | 'still'>[],
    private readonly read: (index: number) => Promise<Blob>,
    ends?: readonly number[],
  ) {
    this.ends = ends;
    this.count = frames.length;
    const bytes = this.bytes;
    if (bytes > MOST_KEPT_BY_ONE || keptBytes + bytes > MOST_KEPT_BYTES) return;
    keptBytes += bytes;
    this.kept = [];
  }

  static async ofPicture(hash: string, signal: AbortSignal): Promise<Animation> {
    const { type, width, height, frames } = readAnimatedPicture(
      new Uint8Array(await (await load(hash, signal)).arrayBuffer()),
    );
    let end = 0;
    const ends = frames.map(({ duration }) => (end += duration / 1000));
    const still = async (index: number) =>
      new Blob([frames[index]!.still() as Uint8Array<ArrayBuffer>], { type });
    return new Animation(width, height, frames, still, ends);
  }

  /** Pictures of a sequence are only fetched when they are needed. The browser keeps the files. */
  static ofSequence(
    hashes: readonly string[],
    { width, height }: { width: number; height: number },
    signal: AbortSignal,
  ): Animation {
    const whole = { x: 0, y: 0, width, height, isBlended: false, dispose: 'keep' as const };
    const frames = hashes.map(() => whole);
    return new Animation(width, height, frames, (index) => load(hashes[index]!, signal));
  }

  /** Whether a frame shows everything on its own, without the ones before. */
  isWhole(index: number): boolean {
    const covers = (frame: Omit<AnimationFrame, 'duration' | 'still'>) =>
      frame.width === this.width && frame.height === this.height;
    const before = this.frames[index - 1];
    if (!before || (covers(this.frames[index]!) && !this.frames[index]!.isBlended)) return true;
    return before.dispose === 'clear' && covers(before);
  }

  async decode(index: number): Promise<DecodedFrame> {
    const bitmap = await decodePicture(await this.read(index));
    return { ...this.frames[index]!, bitmap };
  }

  keptFrame(index: number): ImageBitmap | undefined {
    return this.kept?.[index];
  }

  /** Takes over a complete frame when there is room for all of them. Returns whether it did. */
  adopt(index: number, bitmap: ImageBitmap): boolean {
    if (!this.kept || this.kept[index] || this.isDisposed) return false;
    this.kept[index] = bitmap;
    return true;
  }

  /** Keeps a copy of a complete frame, when there is room for all of them. */
  keep(index: number, source: ImageBitmapSource): void {
    const { kept } = this;
    if (!kept || kept[index]) return;
    void createImageBitmap(source).then(
      (bitmap) => {
        if (this.isDisposed || kept[index]) bitmap.close();
        else kept[index] = bitmap;
      },
      () => undefined,
    );
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    if (!this.kept) return;
    keptBytes -= this.bytes;
    for (const bitmap of this.kept) bitmap?.close();
  }

  private get bytes(): number {
    return this.width * this.height * 4 * this.count;
  }
}

async function load(hash: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(effectFileUrl(hash), { signal });
  if (!response.ok) throw new Error('A file of the effect could not be loaded.');
  return response.blob();
}
