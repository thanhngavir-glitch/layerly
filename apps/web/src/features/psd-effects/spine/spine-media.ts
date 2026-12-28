import {
  readAtlasInfo,
  readSkeletonInfo,
  runtimeFor,
  type Effect,
  type EffectLook,
} from '@design-studio/effects';
import type { Rect } from '@design-studio/psd-io';
import { loadCanvasKit } from '@design-studio/renderer-canvaskit';
import type { StageContext } from '../../psd-viewer/stage-painter.js';
import { loadFile } from '../effect-files.js';
import type { EffectMedia } from '../effect-media.js';
import type { Point } from '../geometry.js';
import { placeIn } from '../playback.js';
import { SharedThings, type Lease } from '../shared.js';
import type { DraftFile } from '../plan-drop.js';
import type { SpineFigure, SpineModel, SpinePart } from './spine-model.js';
import { looksPremultiplied, openPage } from './spine-pages.js';
import { paintSpine } from './spine-painter.js';

const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());

/** Loads the runtime for the version in the file. Pages without Spine effects never need one. */
async function openModel(skeleton: Uint8Array<ArrayBuffer>, atlas: string): Promise<SpineModel> {
  const { version, isBinary } = readSkeletonInfo(skeleton);
  const runtime =
    runtimeFor(version) === '3.8' ? import('./runtime-38.js') : import('./runtime-42.js');
  return (await runtime).openModel({ skeleton, isBinary, atlas });
}

const models = new SharedThings<SpineModel>(() => undefined);
/** The pictures of an atlas by their names. */
const atlases = new SharedThings<Map<string, any>>((pages) =>
  pages.forEach((image) => image.delete()),
);

const filesWith = ({ files }: Effect, role: string) => files.filter((file) => file.role === role);
const hashesOf = (files: Effect['files']) => files.map(({ hash }) => hash).join();

function borrowModel(effect: Effect): Lease<SpineModel> {
  const files = [...filesWith(effect, 'skeleton'), ...filesWith(effect, 'atlas')];
  return models.borrow(hashesOf(files), async (signal) => {
    const [skeleton, atlas] = await Promise.all(files.map(({ hash }) => loadFile(hash, signal)));
    return openModel(await bytesOf(skeleton!), await atlas!.text());
  });
}

function borrowPages(effect: Effect, isPremultiplied: boolean): Lease<Map<string, any>> {
  const files = filesWith(effect, 'page');
  return atlases.borrow(`${isPremultiplied} ${hashesOf(files)}`, async (signal) => {
    const ck = await loadCanvasKit();
    const pages = await Promise.all(
      files.map(async ({ name, hash }) => {
        const bytes = await bytesOf(await loadFile(hash, signal));
        return [keyOf(name), openPage(ck, bytes, isPremultiplied)] as const;
      }),
    );
    return new Map(pages);
  });
}
const keyOf = (name: string) => name.split(/[/\\]/).at(-1)!.normalize('NFC').toLowerCase();

/** A Spine skeleton that plays one of its animations. */
export class SpineMedia implements EffectMedia {
  readonly isBroken = false;
  /** Its box is that of the skeleton as it was drawn, and an animation can reach further. */
  readonly staysInBox = false;
  readonly choices: { animations: readonly string[]; skins: readonly string[] };
  private parts: SpinePart[] = [];
  private pages: { of: Map<string, any>; release: () => void };
  /** The other way to read the colors, on its way. */
  private next?: Lease<Map<string, any>>;
  private isPremultiplied: boolean;
  private isDisposed = false;
  /** What the parts show now. */
  private shown = '';

  private constructor(
    private readonly effect: Effect,
    private readonly model: SpineModel,
    private readonly figure: SpineFigure,
    pages: Map<string, any>,
    private readonly releaseModel: () => void,
    releasePages: () => void,
    private readonly onReady: () => void,
  ) {
    this.pages = { of: pages, release: releasePages };
    this.isPremultiplied = effect.look.isPremultiplied;
    this.choices = { animations: model.animations.map(({ name }) => name), skins: model.skins };
  }

  static async open(effect: Effect, onReady: () => void): Promise<SpineMedia> {
    const model = borrowModel(effect);
    const pages = borrowPages(effect, effect.look.isPremultiplied);
    try {
      const [opened, pictures] = await Promise.all([model.value, pages.value]);
      const figure = opened.newFigure();
      return new SpineMedia(
        ...([effect, opened, figure, pictures, model.release, pages.release, onReady] as const),
      );
    } catch (error) {
      model.release();
      pages.release();
      throw error;
    }
  }

  get box(): Rect {
    const { box } = this.effect.facts;
    if (box.width > 0 && box.height > 0) return box;
    return boundsOf(this.parts) ?? box;
  }

  goTo(time: number, look: EffectLook): boolean {
    this.readColors(look.isPremultiplied);
    const { animation, skin, isLoop } = look;
    const duration = this.model.animations.find(({ name }) => name === animation)?.duration ?? 0;
    const { isOver } = placeIn(time, duration, isLoop);
    const moment = isOver ? duration : time;
    const wanted = JSON.stringify([animation, skin, moment]);
    if (wanted !== this.shown) {
      this.shown = wanted;
      this.figure.setSkin(skin);
      this.figure.pose(animation, moment, isLoop && !isOver);
      this.parts = [...this.figure.parts()];
    }
    return !isOver;
  }

  draw({ ck, canvas }: StageContext, _paint: unknown, { opacity, blend }: EffectLook): void {
    const pictureOf = (page: string) => this.pages.of.get(keyOf(page));
    paintSpine(ck, canvas, this.parts, pictureOf, { opacity, isAdditive: blend === 'additive' });
  }

  covers(point: Point): boolean {
    return this.parts.some((part) => part.kind === 'shape' && hasPoint(part, point));
  }

  dispose(): void {
    this.isDisposed = true;
    this.next?.release();
    this.pages.release();
    this.releaseModel();
  }

  /** The former pictures stay until the others are there. */
  private readColors(isPremultiplied: boolean): void {
    if (this.isPremultiplied === isPremultiplied) return;
    this.isPremultiplied = isPremultiplied;
    this.next?.release();
    const next = (this.next = borrowPages(this.effect, isPremultiplied));
    next.value.then(
      (of) => {
        if (this.isDisposed || this.next !== next) return;
        this.next = undefined;
        this.pages.release();
        this.pages = { of, release: next.release };
        this.onReady();
      },
      () => undefined,
    );
  }
}

function hasPoint(
  { positions, triangles }: Extract<SpinePart, { kind: 'shape' }>,
  { x, y }: Point,
): boolean {
  for (let at = 0; at < triangles.length; at += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => triangles[at + corner]! * 2) as [
      ...[number, number, number],
    ];
    const side = (from: number, to: number) =>
      (positions[to]! - positions[from]!) * (y - positions[from + 1]!) -
      (positions[to + 1]! - positions[from + 1]!) * (x - positions[from]!);
    const sides = [side(a, b), side(b, c), side(c, a)];
    if (sides.every((value) => value >= 0) || sides.every((value) => value <= 0)) return true;
  }
  return false;
}

function boundsOf(parts: readonly SpinePart[]): Rect | undefined {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    if (part.kind !== 'shape') continue;
    for (let at = 0; at < part.positions.length; at += 2) {
      left = Math.min(left, part.positions[at]!);
      right = Math.max(right, part.positions[at]!);
      top = Math.min(top, part.positions[at + 1]!);
      bottom = Math.max(bottom, part.positions[at + 1]!);
    }
  }
  return right > left ? { x: left, y: top, width: right - left, height: bottom - top } : undefined;
}

/** How a skeleton looks best at first. Fails when the runtime cannot read the files. */
export async function firstLook(
  files: readonly DraftFile[],
): Promise<Pick<EffectLook, 'animation' | 'skin' | 'isPremultiplied'>> {
  const fileOf = (role: string) => files.find((file) => file.role === role)!.file;
  const skeleton = await bytesOf(fileOf('skeleton'));
  const atlas = await fileOf('atlas').text();
  const { animations, firstSkin } = await openModel(skeleton, atlas);
  const isWrittenDown = runtimeFor(readSkeletonInfo(skeleton).version) !== '3.8';
  const isPremultiplied = isWrittenDown
    ? readAtlasInfo(atlas).isPremultiplied
    : looksPremultiplied(await loadCanvasKit(), await bytesOf(fileOf('page')));
  return { animation: animations[0]?.name ?? null, skin: firstSkin, isPremultiplied };
}
