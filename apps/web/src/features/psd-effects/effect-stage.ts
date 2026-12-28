import { Signal } from '@design-studio/editor-engine';
import {
  isSlotAbove,
  keyOf,
  placeEffects,
  type Effect,
  type EffectLook,
  type PlacedEffect,
} from '@design-studio/effects';
import { intersectRect, type PsdNode, type Rect } from '@design-studio/psd-io';
import { withPaint } from '@design-studio/psd-render';
import type { StageContext } from '../psd-viewer/stage-painter.js';
import { PictureMedia, type EffectMedia } from './effect-media.js';
import { boundsOf, toEffect, type Point } from './geometry.js';
import { ownTime, type Playback } from './playback.js';

type Loaded = { files: string; media?: EffectMedia; hasFailed: boolean };
/** How far an effect is. Without an entry it is still loading. */
export type MediaStates = ReadonlyMap<string, 'ready' | 'failed'>;

const filesKey = ({ kind, files }: Effect) => `${kind} ${files.map(({ hash }) => hash).join()}`;

/** Plays the effects on the stage of the viewer, each at its place between the layers. */
export class EffectStage {
  readonly states = new Signal<MediaStates>(new Map());
  /** From back to front, with the hidden ones. */
  readonly placed = new Signal<readonly PlacedEffect[]>([]);
  private readonly loaded = new Map<string, Loaded>();
  private bySlot = new Map<string, Effect[]>();
  private readonly waiting = new Set<string>();

  constructor(
    private readonly playback: Playback,
    private readonly schedule: () => void,
  ) {}

  /** The places where the layers have to be cut. */
  get slots(): ReadonlySet<string> {
    return new Set(this.bySlot.keys());
  }

  /** Takes over what there is now. Returns whether the layers have to be cut in another way. */
  update(
    effects: readonly Effect[],
    nodes: readonly PsdNode[],
    original: readonly PsdNode[],
  ): boolean {
    const placed = placeEffects(nodes, effects, original);
    const before = [...this.slots].join();
    this.bySlot = new Map();
    for (const { effect, slot } of placed) {
      if (effect.look.isHidden) continue;
      const key = keyOf(slot);
      this.bySlot.set(key, [...(this.bySlot.get(key) ?? []), effect]);
      this.open(effect);
    }
    const known = new Set(effects.map(({ id }) => id));
    for (const id of [...this.loaded.keys()]) if (!known.has(id)) this.close(id);
    this.placed.publish(placed);
    return before !== [...this.slots].join();
  }

  /**
   * Goes on to this moment. Effects outside of the view stand still, because nobody sees them.
   * Returns whether anything will look different the next time.
   */
  goTo(now: number, view: Rect): boolean {
    const time = this.playback.advance(now);
    let isMoving = false;
    this.waiting.clear();
    for (const effects of this.bySlot.values())
      for (const { id, look } of effects) {
        const media = this.loaded.get(id)?.media;
        const mine = ownTime(time, look);
        if (mine === undefined) {
          this.waiting.add(id);
          isMoving = true;
          continue;
        }
        if (!media || !isInView(look, media.box, view)) continue;
        isMoving = media.goTo(mine, look) || isMoving;
        if (media.isBroken) this.report(id, 'failed');
      }
    return isMoving && this.playback.isPlaying.value;
  }

  readonly drawSlot = (key: string, context: StageContext): void => {
    const { ck, canvas, view } = context;
    for (const { id, look } of this.bySlot.get(key) ?? []) {
      const media = this.loaded.get(id)?.media;
      if (!media || this.waiting.has(id) || !isInView(look, media.box, view)) continue;
      canvas.save();
      canvas.translate(look.x, look.y);
      canvas.rotate(look.rotation, 0, 0);
      canvas.scale(look.scale, look.scale);
      const blend = look.blend === 'additive' ? ck.BlendMode.Plus : ck.BlendMode.SrcOver;
      withPaint(ck, { blend, alpha: look.opacity }, (paint) => media.draw(context, paint, look));
      canvas.restore();
    }
  };

  /** How large an effect is, seen from its pivot. */
  boxOf({ id, facts }: Effect): Rect {
    return this.loaded.get(id)?.media?.box ?? facts.box;
  }

  /** The animations and skins of a skeleton, as soon as it is loaded. */
  choicesOf(id: string): EffectMedia['choices'] {
    return this.loaded.get(id)?.media?.choices;
  }

  /** The front effect with something to see here, unless this layer covers it. */
  effectAt(point: Point, nodes: readonly PsdNode[], layerId?: number): Effect | undefined {
    return [...this.placed.value].reverse().find(({ effect, slot }) => {
      const media = this.loaded.get(effect.id)?.media;
      const isShown = this.bySlot.get(keyOf(slot))?.includes(effect);
      if (!media || !isShown || this.waiting.has(effect.id)) return false;
      if (layerId !== undefined && !isSlotAbove(nodes, slot, layerId)) return false;
      return media.covers(toEffect(effect.look, point));
    })?.effect;
  }

  dispose(): void {
    for (const id of [...this.loaded.keys()]) this.close(id);
  }

  private open(effect: Effect): void {
    const { id } = effect;
    const files = filesKey(effect);
    const known = this.loaded.get(id);
    if (known?.files === files) return;
    if (known) this.close(id);
    const mine: Loaded = { files, hasFailed: false };
    this.loaded.set(id, mine);
    openMedia(effect, this.schedule).then(
      (media) => {
        if (this.loaded.get(id) !== mine) return media.dispose();
        mine.media = media;
        this.report(id, 'ready');
        this.schedule();
      },
      () => this.loaded.get(id) === mine && this.report(id, 'failed'),
    );
  }

  private close(id: string): void {
    this.loaded.get(id)?.media?.dispose();
    this.loaded.delete(id);
    this.report(id);
  }

  private report(id: string, state?: 'ready' | 'failed'): void {
    if (this.states.value.get(id) === state) return;
    const states = new Map(this.states.value);
    if (state) states.set(id, state);
    else states.delete(id);
    this.states.publish(states);
  }
}

async function openMedia(effect: Effect, onReady: () => void): Promise<EffectMedia> {
  if (effect.kind !== 'spine') return PictureMedia.open(effect, onReady);
  const { SpineMedia } = await import('./spine/spine-media.js');
  return SpineMedia.open(effect, onReady);
}

/** A skeleton may not say how large it is, and then it is always drawn. */
function isInView(look: EffectLook, box: Rect, view: Rect): boolean {
  if (box.width === 0 || box.height === 0) return true;
  return intersectRect(boundsOf(look, box), view) !== undefined;
}
