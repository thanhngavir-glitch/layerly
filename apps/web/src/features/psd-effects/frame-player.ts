import type { Animation, DecodedFrame } from './animation.js';

/** Frames that are decoded before they are needed. Large ones need more memory, so fewer. */
const MOST_AHEAD = 6;
const AHEAD_BYTES = 24 * 1024 * 1024;

/**
 * Plays one animation. It has one complete frame and a few that come next, never all of them. When
 * decoding cannot keep up, frames are left out where that is possible.
 */
export class FramePlayer {
  /** What can be drawn now. `version` changes with the content. */
  current?: { source: CanvasImageSource & TexImageSource; version: number };
  private shown = -1;
  private readonly ahead = new Map<number, DecodedFrame | 'loading'>();
  /** A frame that shows everything on its own. It is drawn as it is, without the canvas. */
  private alone?: { bitmap: ImageBitmap; isMine: boolean };
  /** Puts frames together that only change a part of the one before. */
  private canvas?: OffscreenCanvas;
  private context?: OffscreenCanvasRenderingContext2D;
  /** What was there before a frame that is taken away again. */
  private saved?: ImageData;
  private failures = 0;
  private isDisposed = false;
  private readonly length: number;

  constructor(
    private readonly animation: Animation,
    /** Called when a frame has arrived that somebody waits for. */
    private readonly onReady: () => void,
  ) {
    const { width, height, count } = animation;
    const fitting = Math.floor(AHEAD_BYTES / (width * height * 4));
    this.length = Math.min(count, Math.max(2, Math.min(MOST_AHEAD, fitting)));
  }

  /** Goes to a frame as far as it is decoded, and asks for what comes next. */
  show(wanted: number, isLoop: boolean): void {
    const { animation } = this;
    if (this.showKept(wanted)) {
      this.askFor(this.after(wanted, isLoop).filter((index) => !animation.keptFrame(index)));
      return;
    }
    for (let next = this.nextTowards(wanted); next !== undefined; next = this.nextTowards(wanted)) {
      const frame = this.ahead.get(next);
      if (!frame || frame === 'loading') break;
      this.ahead.delete(next);
      this.put(next, frame);
    }
    const start = this.nextTowards(wanted) ?? wanted + 1;
    this.askFor(this.after(start - 1, isLoop));
  }

  dispose(): void {
    this.isDisposed = true;
    for (const frame of this.ahead.values()) if (frame !== 'loading') frame.bitmap.close();
    this.ahead.clear();
    this.current = undefined;
    this.leaveAlone();
  }

  private showKept(wanted: number): boolean {
    const bitmap = this.animation.keptFrame(wanted);
    if (!bitmap) return false;
    if (this.shown === wanted) return true;
    this.shown = wanted;
    // The canvas does not have this frame, so what follows cannot be drawn on it.
    this.context = undefined;
    this.publish(bitmap);
    this.leaveAlone();
    return true;
  }

  /** The next frame on the way, or nothing when it has been reached. */
  private nextTowards(wanted: number): number | undefined {
    const { animation, shown } = this;
    if (shown === wanted) return undefined;
    const isBehind =
      shown < wanted && (this.context !== undefined || this.alone !== undefined || shown < 0);
    let from = isBehind ? shown + 1 : 0;
    // Everything before the last whole frame can be left out.
    for (let index = wanted; index > from; index -= 1) if (animation.isWhole(index)) from = index;
    return from;
  }

  private after(index: number, isLoop: boolean): number[] {
    const { count } = this.animation;
    const next = Array.from({ length: this.length }, (_, step) => index + 1 + step);
    return isLoop ? next.map((each) => each % count) : next.filter((each) => each < count);
  }

  private askFor(wanted: readonly number[]): void {
    for (const [index, frame] of this.ahead)
      if (frame !== 'loading' && !wanted.includes(index)) {
        frame.bitmap.close();
        this.ahead.delete(index);
      }
    if (this.failures > 2) return;
    for (const index of wanted) {
      if (this.ahead.has(index)) continue;
      if (this.ahead.size >= this.length) break;
      this.ahead.set(index, 'loading');
      this.animation.decode(index).then(
        (frame) => {
          if (this.isDisposed) return frame.bitmap.close();
          this.failures = 0;
          this.ahead.set(index, frame);
          this.onReady();
        },
        () => {
          if (this.isDisposed) return;
          this.ahead.delete(index);
          this.failures += 1;
          this.onReady();
        },
      );
    }
  }

  /** Whether nothing can be shown because the files cannot be read. */
  get isBroken(): boolean {
    return this.failures > 2 && this.current === undefined;
  }

  private put(index: number, frame: DecodedFrame): void {
    const { animation } = this;
    const { width, height } = animation;
    const { bitmap, x, y } = frame;
    this.shown = index;
    if (animation.isWhole(index) && frame.width === width && frame.height === height) {
      const isMine = !animation.adopt(index, bitmap);
      this.context = undefined;
      this.publish(bitmap);
      this.leaveAlone();
      this.alone = { bitmap, isMine };
      return;
    }
    const before = this.context || this.alone ? animation.frames[index - 1] : undefined;
    const context = this.contextWithFrameBefore();
    if (animation.isWhole(index) || !before) context.clearRect(0, 0, width, height);
    else if (before.dispose === 'clear')
      context.clearRect(before.x, before.y, before.width, before.height);
    else if (before.dispose === 'restore' && this.saved)
      context.putImageData(this.saved, before.x, before.y);
    this.saved =
      frame.dispose === 'restore'
        ? context.getImageData(x, y, frame.width, frame.height)
        : undefined;
    if (!frame.isBlended) context.clearRect(x, y, frame.width, frame.height);
    context.drawImage(bitmap, x, y);
    bitmap.close();
    animation.keep(index, this.canvas!);
    this.publish(this.canvas!);
    this.leaveAlone();
  }

  private contextWithFrameBefore(): OffscreenCanvasRenderingContext2D {
    const { width, height, frames } = this.animation;
    this.canvas ??= new OffscreenCanvas(width, height);
    if (this.context) return this.context;
    this.context = this.canvas.getContext('2d', {
      willReadFrequently: frames.some(({ dispose }) => dispose === 'restore'),
    })!;
    this.context.clearRect(0, 0, width, height);
    if (this.alone) this.context.drawImage(this.alone.bitmap, 0, 0);
    return this.context;
  }

  private leaveAlone(): void {
    if (this.alone?.isMine) this.alone.bitmap.close();
    this.alone = undefined;
  }

  private publish(source: OffscreenCanvas | ImageBitmap): void {
    this.current = { source, version: (this.current?.version ?? 0) + 1 };
  }
}
