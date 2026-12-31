import { useRef, useState, type ReactNode } from 'react';
import { evaluate, formatNumber } from './expression.js';

type NumberFieldProps = {
  label: string;
  /** What stands before the number. Dragging it sideways changes the value. */
  lead?: ReactNode;
  /** Undefined when the selected layers have different values. */
  value: number | undefined;
  suffix?: string;
  min?: number;
  max?: number;
  decimals?: number;
  step?: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  /** Dragging sends many values between these two, which belong to one undo step. */
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
};

const PIXELS_PER_STEP = 2;

export function NumberField(props: NumberFieldProps) {
  const { label, lead, value, suffix = '', min = -Infinity, max = Infinity } = props;
  const { decimals = 2, step = 1, disabled = false, onCommit } = props;
  const [draft, setDraft] = useState<string>();
  const [isInvalid, setInvalid] = useState(false);
  const scrub = useRef<{ start: number; moved: number; isActive: boolean }>(undefined);
  const wasScrubbed = useRef(false);
  const shown = value === undefined ? '' : `${formatNumber(value, decimals)}${suffix}`;

  const commit = (next: number) => {
    if (disabled) return;
    const factor = 10 ** Math.max(decimals, 2);
    onCommit(Math.round(Math.max(min, Math.min(max, next)) * factor) / factor);
  };
  const stopEditing = () => {
    setDraft(undefined);
    setInvalid(false);
  };
  /** Returns whether the text could be used. */
  const apply = (): boolean => {
    if (draft === undefined || draft === shown) return true;
    const next = evaluate(draft);
    if (next === undefined) return false;
    commit(next);
    return true;
  };

  const classes = ['field'];
  if (disabled) classes.push('is-disabled');
  if (isInvalid) classes.push('is-invalid');
  if (value === undefined) classes.push('is-mixed');
  return (
    <label className={classes.join(' ')} data-tip={disabled ? undefined : label}>
      {lead && (
        <span
          className="field__label"
          data-scrub=""
          onPointerDown={(event) => {
            if (event.button !== 0 || disabled) return;
            event.preventDefault();
            wasScrubbed.current = false;
            event.currentTarget.setPointerCapture(event.pointerId);
            scrub.current = { start: value ?? 0, moved: 0, isActive: false };
          }}
          onPointerMove={(event) => {
            const drag = scrub.current;
            if (!drag) return;
            drag.moved += event.movementX;
            if (!drag.isActive) {
              if (Math.abs(drag.moved) < PIXELS_PER_STEP) return;
              drag.isActive = true;
              wasScrubbed.current = true;
              document.body.classList.add('is-scrubbing');
              props.onScrubStart?.();
            }
            const speed = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
            commit(drag.start + Math.round(drag.moved / PIXELS_PER_STEP) * step * speed);
          }}
          onLostPointerCapture={() => {
            if (scrub.current?.isActive) props.onScrubEnd?.();
            scrub.current = undefined;
            document.body.classList.remove('is-scrubbing');
          }}
          // A click on the label puts the cursor in the field; the end of a drag must not.
          onClick={(event) => wasScrubbed.current && event.preventDefault()}
        >
          {lead}
        </span>
      )}
      <input
        aria-label={label}
        aria-invalid={isInvalid || undefined}
        value={draft ?? shown}
        placeholder={value === undefined ? 'Mixed' : undefined}
        // Not `disabled`, so that people can still mark and copy the number.
        readOnly={disabled}
        aria-disabled={disabled || undefined}
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        onFocus={(event) => {
          // A fixed number goes on showing what others make of it.
          if (!disabled) setDraft(shown);
          event.currentTarget.select();
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => {
          apply();
          stopEditing();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          const input = event.currentTarget;
          if (event.key === 'Enter') {
            event.preventDefault();
            if (!apply()) return setInvalid(true);
            stopEditing();
            requestAnimationFrame(() => input.blur());
          } else if (event.key === 'Escape') {
            event.preventDefault();
            stopEditing();
            requestAnimationFrame(() => input.blur());
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const from = (draft === undefined ? value : evaluate(draft)) ?? value ?? 0;
            const change = step * (event.shiftKey ? 10 : 1) * (event.key === 'ArrowUp' ? 1 : -1);
            commit(from + change);
            setDraft(undefined);
            requestAnimationFrame(() => input.select());
          }
        }}
      />
    </label>
  );
}
