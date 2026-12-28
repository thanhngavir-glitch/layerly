import { LOOK_LIMITS, type Effect, type EffectLook } from '@design-studio/effects';
import { useRef, type PointerEvent } from 'react';
import { useSignal } from '../../ui/use-signal.js';
import { cornersOf, tidyDegrees, toDocument, type Point } from './geometry.js';
import type { PageEffects } from './page-effects.js';

const KNOB_DISTANCE = 22;
const TURN_STEP = 15;
type Drag = { kind: 'scale' | 'turn'; effect: Effect; start: Point; look?: Partial<EffectLook> };

const angleOf = ({ x, y }: Point) => (Math.atan2(y, x) * 180) / Math.PI;

/** The outline of the selected effect, with handles that make it larger and turn it. */
export function EffectOverlay({ page, mayEdit }: { page: PageEffects; mayEdit: boolean }) {
  const { store, stage, viewer } = page;
  const { x, y, zoom } = useSignal(viewer.camera);
  const effects = useSignal(store.effects);
  const selectedId = useSignal(store.selectedId);
  useSignal(stage.states);
  // Handles would be in the way of the layers that somebody wants to click.
  const hasHandles = useSignal(page.picking) === undefined && mayEdit;
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(undefined);
  const effect = effects?.find(({ id }) => id === selectedId);
  if (!effect || effect.look.isHidden) return null;

  const { look } = effect;
  const box = stage.boxOf(effect);
  const onScreen = (point: Point) => ({ x: (point.x - x) * zoom, y: (point.y - y) * zoom });
  const corners = cornersOf(look, box).map(onScreen);
  const pivot = onScreen(look);
  const middle = { x: box.x + box.width / 2, y: box.y };
  const [top, center] = [
    onScreen(toDocument(look, middle)),
    onScreen(toDocument(look, { ...middle, y: box.y + box.height / 2 })),
  ];
  const reach = Math.hypot(top.x - center.x, top.y - center.y) || 1;
  const knob = {
    x: top.x + ((top.x - center.x) / reach) * KNOB_DISTANCE,
    y: top.y + ((top.y - center.y) / reach) * KNOB_DISTANCE,
  };

  /** Seen from the pivot, which stays where it is. */
  const fromPivot = ({ clientX, clientY }: PointerEvent): Point => {
    const { left, top: above } = layer.current!.getBoundingClientRect();
    return { x: clientX - left - pivot.x, y: clientY - above - pivot.y };
  };
  const handle = (kind: Drag['kind'], at: Point, label: string, className = '') => (
    <div
      key={label}
      className={`effect-handle ${className}`.trim()}
      role="button"
      aria-label={label}
      style={{ left: at.x, top: at.y }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { kind, effect, start: fromPivot(event) };
      }}
      onPointerMove={(event) => {
        const { current } = drag;
        if (!current) return;
        const { start, effect: before } = current;
        const now = fromPivot(event);
        if (kind === 'scale') {
          const factor = Math.hypot(now.x, now.y) / Math.max(1, Math.hypot(start.x, start.y));
          const { min, max } = LOOK_LIMITS.scale;
          const scale = Math.round(before.look.scale * factor * 1000) / 1000;
          current.look = { scale: Math.max(min, Math.min(max, scale)) };
        } else {
          const turned = before.look.rotation + angleOf(now) - angleOf(start);
          const step = event.shiftKey ? TURN_STEP : 1;
          current.look = { rotation: tidyDegrees(Math.round(turned / step) * step) };
        }
        store.showDraft(before.id, current.look);
      }}
      onLostPointerCapture={() => {
        const { current } = drag;
        drag.current = undefined;
        if (current?.look) page.change(current.effect, current.look);
        viewer.focus();
      }}
    />
  );
  return (
    <div ref={layer} className="overlay effect-overlay" data-testid="effect-overlay">
      <svg className="overlay viewer-overlay" aria-hidden="true">
        <polygon
          className="outline"
          points={corners.map((corner) => `${corner.x},${corner.y}`).join(' ')}
        />
        {hasHandles && <line className="outline" x1={top.x} y1={top.y} x2={knob.x} y2={knob.y} />}
      </svg>
      {hasHandles &&
        corners.map((corner, index) =>
          handle('scale', corner, `Resize from corner ${index + 1}`, index % 2 ? 'is-rising' : ''),
        )}
      {hasHandles && handle('turn', knob, 'Rotate', 'effect-handle--turn')}
    </div>
  );
}
