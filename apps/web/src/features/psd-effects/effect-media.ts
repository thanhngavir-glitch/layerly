import type { Effect, EffectLook } from '@design-studio/effects';
import type { Rect } from '@design-studio/psd-io';
import type { StageContext } from '../psd-viewer/stage-painter.js';
import { Animation } from './animation.js';
import { FramePlayer } from './frame-player.js';
import type { Point } from './geometry.js';
import { placeIn } from './playback.js';
import { SharedThings, type Lease } from './shared.js';

/** What an effect shows. It draws itself around its pivot, at its original size. */
export interface EffectMedia {
  /** How large it is, seen from its pivot. */
  readonly box: Rect;
  /** Whether nothing of it is ever drawn outside of its box. */
  readonly staysInBox: boolean;
  /** Goes to a moment, in the seconds of the effect. Returns whether something will still move. */
  goTo(time: number, look: EffectLook): boolean;
  /** `paint` has the opacity and the blending of the effect. */
  draw(context: StageContext, paint: any, look: EffectLook): void;
  /** Whether there is something to see at this place. */
  covers(point: Point): boolean;
  readonly isBroken: boolean;
  /** What a skeleton can do and wear. */
  readonly choices?: { animations: readonly string[]; skins: readonly string[] };
  dispose(): void;
}

const animations = new SharedThings<Animation>((animation) => animation.dispose());

/** Two effects with the same files have the same frames. */
function borrowAnimation({ kind, files, facts }: Effect): Lease<Animation> {
  const own = files.filter(({ role }) => role === 'picture' || role === 'frame');
  const hashes = own.map(({ hash }) => hash);
  return animations.borrow(`${kind === 'sequence'} ${hashes.join()}`, async (signal) =>
    kind === 'sequence'
      ? Animation.ofSequence(hashes, facts.box, signal)
      : Animation.ofPicture(hashes[0]!, signal),
  );
}

const probe = () => new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
let pixel: OffscreenCanvasRenderingContext2D | undefined;

/** An animated picture or a sequence. */
export class PictureMedia implements EffectMedia {
  readonly staysInBox = true;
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
    const { value, release } = borrowAnimation(effect);
    try {
      return new PictureMedia(await value, release, onReady);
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
    // Browsers undo the premultiplying when they copy a canvas, but not with these pictures.
    const isPremultiplied = current.source instanceof ImageBitmap;
    if (!this.texture) {
      const info = {
        ...{ width, height, colorType: ck.ColorType.RGBA_8888 },
        ...{ alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB },
      };
      const image = surface.makeImageFromTextureSource(current.source, info, isPremultiplied);
      if (!image) return;
      this.texture = { image, version: current.version, gpu };
    } else if (this.texture.version !== current.version) {
      surface.updateTextureFromSource(this.texture.image, current.source, isPremultiplied);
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
