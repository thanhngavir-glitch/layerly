import {
  anchorTo,
  keyOf,
  type Anchor,
  type Effect,
  type EffectLook,
  type PlacedEffect,
} from '@design-studio/effects';
import type { Rect } from '@design-studio/psd-io';
import { StepOrder } from '../psd-viewer/step-order.js';
import type { PsdViewer } from '../psd-viewer/viewer.js';
import { EffectStage } from './effect-stage.js';
import type { EffectStore } from './effect-store.js';
import { boundsOf, toEffect, type Point } from './geometry.js';
import type { Playback } from './playback.js';

/** Copies are put a little to the side, so that both can be seen. */
const COPY_OFFSET = 16;
const LARGEST_ZOOM = 8;
const VIEW_MARGIN = 96;

/** The effects on the file that is open, and what people do with them there. */
export class PageEffects {
  readonly stage: EffectStage;
  /** Layers and effects are taken back in the order in which they were changed. */
  readonly steps: StepOrder;
  private readonly stops: (() => void)[];

  constructor(
    readonly viewer: PsdViewer,
    readonly store: EffectStore,
    readonly playback: Playback,
    /** Everybody can look at effects, but not everybody may change them. */
    readonly mayEdit: () => boolean,
  ) {
    const { arrangement, selection } = viewer;
    this.stage = new EffectStage(playback, viewer.schedule);
    this.steps = new StepOrder([arrangement, store]);
    const update = () => {
      const { value = [] } = store.effects;
      const isCut = this.stage.update(value, viewer.nodes, viewer.manifest.children);
      if (isCut) viewer.recompose();
      else viewer.schedule();
    };
    this.stops = [
      store.effects.subscribe(update),
      arrangement.nodes.subscribe(update),
      playback.isPlaying.subscribe(viewer.schedule),
      // Either layers or an effect are selected.
      selection.subscribe(() => {
        if (selection.value.ids.size > 0) store.selectedId.publish(undefined);
      }),
      viewer.area.subscribe(() => viewer.area.value && store.selectedId.publish(undefined)),
    ];
    update();
    viewer.invite(this.stage);
  }

  dispose(): void {
    this.stops.forEach((stop) => stop());
    this.viewer.invite(undefined);
    this.stage.dispose();
  }

  select(id: string | undefined): void {
    if (id !== undefined) this.viewer.clear();
    this.store.selectedId.publish(id);
  }

  restart(): void {
    this.playback.restart();
    this.viewer.schedule();
  }

  /** What is under the pointer: the selected effect, or else the front one with pixels there. */
  at(point: Point, layerId?: number): Effect | undefined {
    const { selected } = this.store;
    if (selected && !selected.look.isHidden && this.isWithin(selected, point)) return selected;
    return this.stage.effectAt(point, this.viewer.nodes, layerId);
  }

  private isWithin(effect: Effect, point: Point): boolean {
    const { x, y } = toEffect(effect.look, point);
    const box = this.stage.boxOf(effect);
    return x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;
  }

  /** The upright box around an effect, in the document. */
  boundsOf(effect: Effect): Rect {
    return boundsOf(effect.look, this.stage.boxOf(effect));
  }

  zoomTo(effect: Effect): void {
    this.viewer.zoomToFrame(this.boundsOf(effect), VIEW_MARGIN, LARGEST_ZOOM);
  }

  // ---- Dragging. Nothing is saved before the end.

  private dragged?: { effect: Effect; to?: Point };

  /** Counts from where the effect was when the drag started. */
  dragBy(effect: Effect, by: Point): void {
    const to = { x: Math.round(effect.look.x + by.x), y: Math.round(effect.look.y + by.y) };
    // Escape has ended this drag, although the button is still held.
    if (this.dragged && !this.dragged.to) return;
    this.dragged = { effect, to };
    this.store.showDraft(effect.id, to);
  }

  endDrag(): void {
    const { effect, to } = this.dragged ?? {};
    this.dragged = undefined;
    if (effect && to) this.change(effect, to);
  }

  /** Returns whether something was dragged. */
  cancelDrag(): boolean {
    if (!this.dragged?.to) return false;
    const { effect } = this.dragged;
    this.dragged = { effect };
    this.store.showDraft(effect.id, undefined);
    return true;
  }

  // ---- Changing

  change(effect: Effect, look: Partial<EffectLook>, key?: string): void {
    this.store.change(effect.id, { look }, key && `${key} ${effect.id}`);
  }

  toggleHidden({ id, look }: Effect): void {
    this.store.change(id, { look: { isHidden: !look.isHidden } });
  }

  nudge(effect: Effect, x: number, y: number): void {
    const { look } = effect;
    this.change(effect, { x: look.x + x, y: look.y + y }, 'nudge');
  }

  async duplicate({ kind, name, look, files }: Effect): Promise<void> {
    const added = await this.store.add({
      ...{ kind, name },
      // The server puts it in front of the others.
      look: { ...look, x: look.x + COPY_OFFSET, y: look.y + COPY_OFFSET, order: undefined },
      files: files.map(({ role, name: title, hash }) => ({ role, name: title, hash })),
    });
    this.select(added.id);
  }

  /** Ties an effect to a layer, or lays it on top of everything. */
  tieTo(effect: Effect, layerId?: number, side: Anchor['side'] = 'above'): void {
    const anchor =
      layerId === undefined ? null : anchorTo(this.viewer.manifest.children, layerId, side);
    if (anchor !== undefined) this.change(effect, { anchor });
  }

  /** The effects at the same place, from back to front. */
  private neighbours({ id }: Effect): PlacedEffect[] {
    const all = this.stage.placed.value;
    const mine = all.find(({ effect }) => effect.id === id);
    const isFree = (one: PlacedEffect) => one.effect.look.anchor === null || one.isLost;
    return mine
      ? all.filter((one) => keyOf(one.slot) === keyOf(mine.slot) && isFree(one) === isFree(mine))
      : [];
  }

  canShift(effect: Effect, by: 1 | -1): boolean {
    const all = this.neighbours(effect);
    const at = all.findIndex((one) => one.effect.id === effect.id);
    return at >= 0 && all[at + by] !== undefined;
  }

  /** Swaps places with the next effect in front or behind. */
  shift(effect: Effect, by: 1 | -1): void {
    const orders = this.neighbours(effect).map((one) => one.effect);
    const at = orders.findIndex(({ id }) => id === effect.id);
    const next = orders[at + by];
    if (at < 0 || !next) return;
    const beyond = orders[at + 2 * by];
    const order = beyond ? (next.look.order + beyond.look.order) / 2 : next.look.order + by;
    this.change(effect, { order });
  }
}
