import type { Effect, EffectLook } from '@design-studio/effects';
import type { Rect } from '@design-studio/psd-io';
import type { StageContext } from '../psd-viewer/stage-painter.js';
import { Animation } from './animation.js';
import { FramePlayer } from './frame-player.js';
import type { Point } from './geometry.js';
import { placeIn } from './playback.js';

/** What an effect shows. It draws itself around its pivot, at its original size. */
export interface EffectMedia {
  /** How large it is, seen from its pivot. */
  readonly box: Rect;
  /** Goes to a moment, in the seconds of the effect. Returns whether something will still move. */
  goTo(time: number, look: EffectLook): boolean;
  draw(context: StageContext, paint: any): void;
  /** Whether there is something to see at this place. */
  covers(point: Point): boolean;
  readonly isBroken: boolean;
  dispose(): void;
}

type Shared = { animation: Promise<Animation>; users: number; abort: AbortController };
const shared = new Map<string, Shared>();

/** Two effects with the same files have the same frames. */
function shareAnimation({ kind, files, facts }: Effect): {
  animation: Promise<Animation>;
  release: () => void;
} {
  const own = files.filter(({ role }) => role === 'picture' || role === 'frame');
  const hashes = own.map(({ hash }) => hash);
  const key = `${kind === 'sequence'} ${hashes.join()}`;
  let entry = shared.get(key);
  if (!entry) {
    const abort = new AbortController();
    const animation =
      kind === 'sequence'
        ? Promise.resolve(Animation.ofSequence(hashes, facts.box, abort.signal))
        : Animation.ofPicture(hashes[0]!, abort.signal);
    entry = { animation, users: 0, abort };
    shared.set(key, entry);
    // One that failed is tried again by the next effect that needs it.
    animation.catch(() => shared.get(key) === entry && shared.delete(key));
  }
  const mine = entry;
  mine.users += 1;
  const release = () => {
    mine.users -= 1;
    if (mine.users > 0) return;
    mine.abort.abort();
    if (shared.get(key) === mine) shared.delete(key);
    void mine.animation.then((animation) => animation.dispose()).catch(() => undefined);
  };
  return { animation: mine.animation, release };
}

const probe = () => new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
let pixel: OffscreenCanvasRenderingContext2D | undefined;

/** An animated picture or a sequence. */
export class PictureMedia implements EffectMedia {
  private readonly player: FramePlayer;
  private texture?: { image: any; version: number; gpu: any };

  private constructor(
    private readonly animation: Animation,
    private readonly release: () => void,
    onReady: () => void,
  ) {
    this.player = new FramePlayer(animation, onReady);
  }

  static async open(effect: Effect, onReady: () => void): Promise<PictureMedia> {
    const { animation, release } = shareAnimation(effect);
    try {
      return new PictureMedia(await animation, release, onReady);
    } catch (error) {
      release();
      throw error;
    }
  }

  get box(): Rect {
    const { width, height } = this.animation;
    return { x: -width / 2, y: -height / 2, width, height };
  }

  get isBroken(): boolean {
    return this.player.isBroken;
  }

  goTo(time: number, { isLoop, fps }: EffectLook): boolean {
    const { ends, count } = this.animation;
    const { at, isOver } = placeIn(time, ends?.at(-1) ?? count / fps, isLoop);
    const found = ends ? ends.findIndex((end) => end > at) : Math.floor(at * fps);
    this.player.show(found < 0 ? count - 1 : Math.min(count - 1, found), isLoop);
    return !isOver;
  }

  draw({ ck, canvas, surface, gpu }: StageContext, paint: any): void {
    const { current } = this.player;
    if (!current) return;
    // The textures of a graphics context that was lost are gone with it.
    if (this.texture?.gpu !== gpu) this.texture = undefined;
    const { width, height } = this.animation;
    if (!this.texture) {
      const info = {
        ...{ width, height, colorType: ck.ColorType.RGBA_8888 },
        ...{ alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB },
      };
      const image = surface.makeImageFromTextureSource(current.source, info, true);
      if (!image) return;
      this.texture = { image, version: current.version, gpu };
    } else if (this.texture.version !== current.version) {
      surface.updateTextureFromSource(this.texture.image, current.source, true);
      this.texture.version = current.version;
    }
    const { x, y } = this.box;
    const { FilterMode, MipmapMode } = ck;
    canvas.drawImageOptions(
      ...[this.texture.image, x, y, FilterMode.Linear, MipmapMode.None, paint],
    );
  }

  covers({ x, y }: Point): boolean {
    const { box, player } = this;
    const [left, top] = [Math.floor(x - box.x), Math.floor(y - box.y)];
    const isInside = left >= 0 && top >= 0 && left < box.width && top < box.height;
    if (!isInside || !player.current) return false;
    pixel ??= probe();
    pixel.clearRect(0, 0, 1, 1);
    pixel.drawImage(player.current.source, left, top, 1, 1, 0, 0, 1, 1);
    return pixel.getImageData(0, 0, 1, 1).data[3]! > 8;
  }

  dispose(): void {
    this.texture?.image.delete();
    this.texture = undefined;
    this.player.dispose();
    this.release();
  }
}
