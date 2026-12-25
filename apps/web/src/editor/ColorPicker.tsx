import type { Paint } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';
import type { Size } from '@design-studio/geometry';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { fromHsv, parseHex, toHex, toHsv, type Hsv, type Rgb } from '../ui/color.js';
import { Icon } from '../ui/Icon.js';
import { NumberField } from '../ui/NumberField.js';
import { place } from '../ui/placement.js';
import { ImageControls } from './ImageControls.js';
import { HexField } from './PaintRow.js';

type Change = { color?: Rgb; opacity?: number };
type ColorPickerProps = {
  controller: EditorController;
  anchor: HTMLElement;
  paint: Paint;
  /** The layer that a picture would fill. Without it only colours can be chosen. */
  box?: Size;
  onChange: (paint: Paint) => void;
  onClose: () => void;
};
export const BLACK = { r: 0, g: 0, b: 0, a: 1 };

const MAX_SWATCHES = 16;
const GREY = { r: 0.77, g: 0.77, b: 0.77, a: 1 };
const limit = (value: number) => Math.max(0, Math.min(1, value));

/** The colours used on the page, the most common ones first. */
function pageColors(controller: EditorController): string[] {
  const counts = new Map<string, number>();
  const nodes = controller.scene.getRenderTree().flatMap((node) => node.content ?? [node]);
  for (const { fills = [], stroke } of nodes)
    for (const { color, image } of [...fills, ...(stroke?.paints ?? [])]) {
      if (image) continue;
      const [r, g, b] = color;
      const hex = toHex({ r, g, b });
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, MAX_SWATCHES).map(([hex]) => hex);
}

/** Chooses a colour or, where that is possible, a picture. */
export function ColorPicker({ controller, anchor, paint, box, onChange, onClose }: ColorPickerProps) {
  const { commands } = controller;
  const element = useRef<HTMLDivElement>(null);
  const [showsImage, setShowsImage] = useState(paint.type === 'IMAGE');

  useLayoutEffect(() => place(element.current!, anchor.getBoundingClientRect(), 'left-start', 12), []);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      const isInside = element.current!.contains(target) || anchor.contains(target);
      // The menu of the picker lies outside of it on the page.
      if (!isInside && !target.closest('[role=menu]')) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      commands.endGesture();
    };
  }, []);

  const showColor = () => {
    setShowsImage(false);
    if (paint.type === 'IMAGE') onChange({ ...paint, type: 'SOLID', color: paint.color ?? GREY });
  };
  const showImage = () => {
    setShowsImage(true);
    if (paint.type !== 'IMAGE' && paint.imageHash) onChange({ ...paint, type: 'IMAGE' });
  };
  return createPortal(
    <div
      ref={element}
      className="popover cp"
      role="dialog"
      aria-label="Color picker"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="cp__tabs">
        <span className="cp__title">Custom</span>
        <span className="spacer" />
        <button
          className="icon-btn"
          type="button"
          aria-label="Close color picker"
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      {box && (
        <div className="cp__types" role="group" aria-label="Paint type">
          <button
            className="icon-btn"
            type="button"
            aria-label="Solid"
            aria-pressed={!showsImage}
            data-tip="Solid"
            onClick={showColor}
          >
            <Icon name="square" />
          </button>
          <button
            className="icon-btn"
            type="button"
            aria-label="Image"
            aria-pressed={showsImage}
            data-tip="Image"
            onClick={showImage}
          >
            <Icon name="image" />
          </button>
        </div>
      )}
      {showsImage && box ? (
        <ImageControls controller={controller} paint={paint} box={box} onChange={onChange} />
      ) : (
        <ColorControls controller={controller} paint={paint} onChange={onChange} />
      )}
    </div>,
    document.body,
  );
}

type ControlsProps = Pick<ColorPickerProps, 'controller' | 'paint' | 'onChange'>;

function ColorControls({ controller, paint, onChange: change }: ControlsProps) {
  const { commands } = controller;
  const color = paint.color ?? BLACK;
  const { opacity } = paint;
  const onChange = (next: Change) =>
    change({
      ...paint,
      type: 'SOLID',
      color: next.color ? { ...next.color, a: color.a } : color,
      opacity: next.opacity ?? opacity,
    });
  // Grey has no hue and black no saturation, so remember what was picked last.
  const [picked, setPicked] = useState<Hsv>(() => toHsv(color));
  const hsv = toHex(fromHsv(picked)) === toHex(color) ? picked : toHsv(color);
  const swatches = useMemo(() => pageColors(controller), [controller]);

  const pick = (change: Partial<Hsv>) => {
    const next = { ...hsv, ...change };
    setPicked(next);
    onChange({ color: fromHsv(next) });
  };
  /** Follows the pointer from press to release as one undo step. */
  const dragging = (move: (x: number, y: number) => void) => {
    const follow = (event: ReactPointerEvent<HTMLElement>) => {
      const box = event.currentTarget.getBoundingClientRect();
      move(
        limit((event.clientX - box.left) / box.width),
        limit((event.clientY - box.top) / box.height),
      );
    };
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        commands.beginGesture();
        follow(event);
      },
      onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event);
      },
      onLostPointerCapture: () => commands.endGesture(),
    };
  };
  const slider = (label: string, value: number, max: number, set: (value: number) => void) => ({
    role: 'slider',
    tabIndex: 0,
    'aria-label': label,
    'aria-valuemin': 0,
    'aria-valuemax': max,
    'aria-valuenow': Math.round(value),
    onKeyDown: (event: React.KeyboardEvent) => {
      const step = event.shiftKey ? 10 : 1;
      const change = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[event.key];
      if (!change) return;
      event.preventDefault();
      set(Math.max(0, Math.min(max, Math.round(value) + change)));
    },
  });
  const hex = toHex(color);
  return (
    <div style={{ '--h': hsv.h, '--cp-color': `#${hex}` } as CSSProperties}>
      <div
        className="cp__sv"
        data-testid="color-area"
        {...dragging((x, y) => pick({ s: x, v: 1 - y }))}
      >
        <span className="knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
      </div>
      <div className="cp__sliders cp__sliders--wide">
        <div className="cp__tracks">
          <div
            className="cp__track hue"
            {...slider('Hue', hsv.h, 359, (h) => pick({ h }))}
            {...dragging((x) => pick({ h: x * 359 }))}
          >
            <span className="knob" style={{ left: `${(hsv.h / 359) * 100}%` }} />
          </div>
          <div
            className="cp__track alpha"
            {...slider('Opacity', opacity * 100, 100, (value) => onChange({ opacity: value / 100 }))}
            {...dragging((x) => onChange({ opacity: Math.round(x * 100) / 100 }))}
          >
            <span className="knob" style={{ left: `${opacity * 100}%` }} />
          </div>
        </div>
      </div>
      <div className="cp__values cp__values--hex">
        <span className="cp__format">Hex</span>
        <div className="field field--text">
          <HexField label="Hex color" value={hex} onChange={(next) => onChange({ color: next })} />
        </div>
        <NumberField
          label="Opacity"
          suffix="%"
          min={0}
          max={100}
          decimals={0}
          value={opacity * 100}
          onCommit={(percent) => onChange({ opacity: percent / 100 })}
        />
      </div>
      {swatches.length > 0 && (
        <>
          <div className="cp__section-title">On this page</div>
          <div className="cp__swatches">
            {swatches.map((swatch) => (
              <button
                key={swatch}
                className="swatch"
                type="button"
                aria-label={`#${swatch}`}
                data-tip={`#${swatch}`}
                style={{ '--swatch': `#${swatch}` } as CSSProperties}
                onClick={() => onChange({ color: parseHex(swatch)! })}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
