import { Signal } from '@design-studio/editor-engine';
import type { Anchor, Effect, EffectLook } from '@design-studio/effects';
import type { PsdNode, Rect } from '@design-studio/psd-io';
import { showToast } from '../../ui/Toast.js';
import { StepOrder } from '../psd-viewer/step-order.js';
import type { PsdViewer } from '../psd-viewer/viewer.js';
import { EffectStage } from './effect-stage.js';
import type { EffectStore } from './effect-store.js';
import { boundsOf, cornersOf, toEffect, type Point } from './geometry.js';
import {
  atBack,
  beside,
  effectDropAt,
  inFront,
  unitsBeyond,
  unitsIn,
  type EffectDrop,
  type EffectPlace,
  type Surroundings,
} from './placing.js';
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
  /** Somebody chooses the layer on the picture that this effect should lie above or below. */
  readonly picking = new Signal<{ id: string; side: Anchor['side'] } | undefined>(undefined);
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
    if (this.picking.value && this.picking.value.id !== id) this.stopPicking();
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

  // ---- Between the layers

  /** What decides about the place of an effect. */
  private around({ id }: Effect): Surroundings {
    const { nodes, manifest } = this.viewer;
    return { nodes, original: manifest.children, placed: this.stage.placed.value, id };
  }

  put(effect: Effect, place: EffectPlace | undefined): void {
    if (place) this.change(effect, place);
  }

  dropAt(
    effect: Effect,
    rows: Parameters<typeof effectDropAt>[1],
    position: number,
  ): EffectDrop | undefined {
    return effectDropAt(this.around(effect), rows, position);
  }

  tieTo(effect: Effect, layerId: number, side: Anchor['side']): void {
    this.put(effect, beside(this.around(effect), layerId, side));
  }

  toFront(effect: Effect): void {
    this.put(effect, inFront(this.around(effect)));
  }

  toBack(effect: Effect): void {
    this.put(effect, atBack(this.around(effect)));
  }

  private lastStep: Promise<void> = Promise.resolve();

  /**
   * Passes the next layer that has something to see where the effect is. Others are left out,
   * because nobody could tell what the step did. Quick steps follow each other.
   */
  step({ id }: Effect, side: Anchor['side']): Promise<void> {
    this.lastStep = this.lastStep.then(async () => {
      const effect = this.store.get(id);
      if (!effect) return;
      const corners = this.cornersOf(effect);
      const around = this.around(effect);
      for (const unit of unitsBeyond(around, side, this.viewer.isVisible))
        if (await this.viewer.hasPixelsIn(unit, corners))
          return this.put(effect, beside(around, unit.base.id, side));
      showToast(
        side === 'below'
          ? 'There is no other layer under this effect.'
          : 'There is no other layer over this effect.',
      );
    });
    return this.lastStep;
  }

  /** The layers with something to see where the effect is, the front one first. */
  async layersAt(effect: Effect): Promise<PsdNode[]> {
    const corners = this.cornersOf(effect);
    const units = unitsIn(this.viewer.nodes, this.viewer.isVisible).reverse();
    const found = await Promise.all(
      units.map(async (unit) =>
        (await this.viewer.hasPixelsIn(unit, corners)) ? [unit.base] : [],
      ),
    );
    return found.flat();
  }

  private cornersOf(effect: Effect): Point[] {
    return cornersOf(effect.look, this.stage.boxOf(effect));
  }

  // ---- Choosing a layer on the picture

  startPicking(effect: Effect, side: Anchor['side']): void {
    this.select(effect.id);
    this.viewer.tool.publish('select');
    this.picking.publish({ id: effect.id, side });
  }

  /** Returns whether somebody was choosing. */
  stopPicking(): boolean {
    if (!this.picking.value) return false;
    this.picking.publish(undefined);
    this.viewer.hovered.publish(undefined);
    return true;
  }

  finishPicking(layerId: number): void {
    const { value } = this.picking;
    const effect = value && this.store.get(value.id);
    this.stopPicking();
    if (effect) this.tieTo(effect, layerId, value.side);
  }
}
