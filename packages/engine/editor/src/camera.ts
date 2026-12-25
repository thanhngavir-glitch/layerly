import type { Point, Rect, Size } from '@design-studio/geometry';
import { Signal } from './signal.js';

/** `x` and `y` are the world position of the top left corner of the canvas. */
export type CameraState = { x: number; y: number; zoom: number };

export type WheelInput = {
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  /** Browsers report pinching on a trackpad as a wheel event with Ctrl held. */
  isPinch?: boolean;
  /** ⌘ or Ctrl is held, or two fingers are pinching. */
  mod?: boolean;
  shift?: boolean;
};

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 256;
const LEVELS = [
  0.02, 0.03, 0.06, 0.13, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8, 16, 32, 64, 128, 256,
];

/** No single wheel event zooms further than this, so one notch of a mouse wheel is about 1.16 times. */
const MAX_ZOOM_STEP = 0.15;
/** Pinching sends small steps that should follow the fingers; scrolling sends large ones, and many of them. */
const PINCH_ZOOM_SPEED = 0.008;
const SCROLL_ZOOM_SPEED = 0.0015;

function limit(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

export class Camera extends Signal<CameraState> {
  constructor() {
    super({ x: 0, y: 0, zoom: 1 });
  }

  set(change: Partial<CameraState>): void {
    const next = { ...this.value, ...change };
    this.publish({ ...next, zoom: limit(next.zoom) });
  }

  /** Moves the view by a distance in screen pixels. */
  pan(dx: number, dy: number): void {
    const { x, y, zoom } = this.value;
    this.publish({ x: x + dx / zoom, y: y + dy / zoom, zoom });
  }

  /** Changes the zoom while the world point under `screen` stays where it is. */
  zoomTo(zoom: number, screen: Point): void {
    const before = this.screenToWorld(screen);
    const next = limit(zoom);
    this.publish({ x: before.x - screen.x / next, y: before.y - screen.y / next, zoom: next });
  }

  zoomAt(factor: number, screen: Point): void {
    this.zoomTo(this.value.zoom * factor, screen);
  }

  /** Moves the view, or zooms with ⌘ or Ctrl held and while pinching. */
  wheel(input: WheelInput, { wheelZooms = false, invertZoom = false } = {}): void {
    const { deltaX, deltaY, mod, shift, isPinch } = input;
    if (mod || (wheelZooms && !shift)) {
      const amount = deltaY * (isPinch ? PINCH_ZOOM_SPEED : SCROLL_ZOOM_SPEED);
      const step = Math.max(-MAX_ZOOM_STEP, Math.min(MAX_ZOOM_STEP, amount));
      this.zoomAt(Math.exp(invertZoom ? step : -step), input);
    } else if (shift && deltaX === 0) this.pan(deltaY, 0);
    else this.pan(deltaX, deltaY);
  }

  /** Goes to the next round zoom level. */
  step(direction: 1 | -1, screen: Point): void {
    const { zoom } = this.value;
    const next =
      direction > 0
        ? LEVELS.find((level) => level > zoom * 1.001)
        : LEVELS.filter((level) => level < zoom * 0.999).pop();
    if (next) this.zoomTo(next, screen);
  }

  /** Centres the area and zooms so that it fits, without going beyond `maxZoom`. */
  fit(area: Rect, view: Size, padding = 64, maxZoom = 1): void {
    const room = {
      width: Math.max(1, view.width - padding * 2),
      height: Math.max(1, view.height - padding * 2),
    };
    const zoom = Math.min(
      room.width / Math.max(area.width, 1e-6),
      room.height / Math.max(area.height, 1e-6),
      maxZoom,
    );
    this.centerOn(area, view, limit(zoom));
  }

  centerOn(area: Rect, view: Size, zoom = this.value.zoom): void {
    this.publish({
      x: area.x + area.width / 2 - view.width / zoom / 2,
      y: area.y + area.height / 2 - view.height / zoom / 2,
      zoom,
    });
  }

  /** Centres a place that is out of view, or closer to its edge than `margin`. */
  reveal(point: Point, view: Size, margin: number): void {
    const { x, y } = this.worldToScreen(point);
    const isVisible =
      x >= margin && y >= margin && x <= view.width - margin && y <= view.height - margin;
    if (!isVisible) this.centerOn({ ...point, width: 0, height: 0 }, view);
  }

  worldToScreen(point: Point): Point {
    const { x, y, zoom } = this.value;
    return { x: (point.x - x) * zoom, y: (point.y - y) * zoom };
  }

  screenToWorld(point: Point): Point {
    const { x, y, zoom } = this.value;
    return { x: point.x / zoom + x, y: point.y / zoom + y };
  }
}
