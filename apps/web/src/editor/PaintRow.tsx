import type { Paint } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';
import type { Size } from '@design-studio/geometry';
import { useRef, useState, type CSSProperties } from 'react';
import { blobUrl } from '../app/blobs.js';
import { parseHex, toHex } from '../ui/color.js';
import { Icon } from '../ui/Icon.js';
import { NumberField } from '../ui/NumberField.js';
import { BLACK, ColorPicker } from './ColorPicker.js';

type PaintRowProps = {
  controller: EditorController;
  label: string;
  paint: Paint;
  /** The layer this paints. Pictures can be chosen only when it is given. */
  box?: Size;
  onChange: (paint: Paint) => void;
  onRemove?: () => void;
};

/** One fill or stroke colour: swatch, hex value, opacity, visibility and removal. */
export function PaintRow({ controller, label, paint, box, onChange, onRemove }: PaintRowProps) {
  const [isPicking, setPicking] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const color = paint.color ?? BLACK;
  const isImage = paint.type === 'IMAGE' && Boolean(paint.imageHash);
  const name = label.toLowerCase();
  const setColor = (next: { r: number; g: number; b: number }) =>
    onChange({ ...paint, color: { ...next, a: color.a } });
  return (
    <div ref={row} className="paint-row">
      <div className="paint">
        <button
          className="swatch"
          type="button"
          aria-label={`${label} color`}
          aria-haspopup="dialog"
          aria-expanded={isPicking}
          style={
            isImage
              ? { background: `center / cover url("${blobUrl(paint.imageHash!)}")` }
              : ({
                  '--swatch': `#${toHex(color)}${alphaHex(paint.opacity * color.a)}`,
                } as CSSProperties)
          }
          onClick={() => setPicking(!isPicking)}
        />
        {isImage ? (
          <span className="name">Image</span>
        ) : (
          <HexField label={`${label} hex`} value={toHex(color)} onChange={setColor} />
        )}
      </div>
      <NumberField
        label={`${label} opacity`}
        suffix="%"
        min={0}
        max={100}
        decimals={0}
        value={paint.opacity * 100}
        onCommit={(percent) => onChange({ ...paint, opacity: percent / 100 })}
      />
      {onRemove ? (
        <>
          <button
            className="icon-btn"
            type="button"
            aria-label={paint.visible ? `Hide ${name}` : `Show ${name}`}
            data-tip={paint.visible ? `Hide ${name}` : `Show ${name}`}
            onClick={() => onChange({ ...paint, visible: !paint.visible })}
          >
            <Icon name={paint.visible ? 'eye' : 'eye-off'} />
          </button>
          <button
            className="icon-btn"
            type="button"
            aria-label={`Remove ${name}`}
            data-tip={`Remove ${name}`}
            onClick={onRemove}
          >
            <Icon name="minus" />
          </button>
        </>
      ) : (
        <>
          <span />
          <span />
        </>
      )}
      {isPicking && (
        <ColorPicker
          controller={controller}
          anchor={row.current!}
          paint={paint}
          box={box}
          onChange={onChange}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

function alphaHex(alpha: number): string {
  return Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0');
}

export function HexField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (color: { r: number; g: number; b: number }) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const finish = () => {
    const color = draft === undefined ? undefined : parseHex(draft);
    if (color && toHex(color) !== value) onChange(color);
    setDraft(undefined);
  };
  return (
    <input
      aria-label={label}
      value={draft ?? value}
      autoComplete="off"
      spellCheck={false}
      maxLength={9}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        event.stopPropagation();
        const input = event.currentTarget;
        if (event.key === 'Enter') finish();
        else if (event.key === 'Escape') setDraft(undefined);
        else return;
        event.preventDefault();
        requestAnimationFrame(() => input.blur());
      }}
    />
  );
}
