import { useId, useRef, useState } from 'react';
import { showToast } from './Toast.js';

/** A text that is there to be copied, like a link. Without a value it is still on its way. */
export function CopyField({
  label,
  value,
  button,
  hint,
}: {
  label: string;
  value?: string;
  button: string;
  hint?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [isCopied, setCopied] = useState(false);
  const copy = () => {
    input.current!.select();
    navigator.clipboard.writeText(value!).then(
      () => setCopied(true),
      () => showToast('Copy the selected link with ⌘C'),
    );
  };
  return (
    <div className="copy-field">
      <label className="dlg-label" htmlFor={id}>
        {label}
      </label>
      <div className="copy-row">
        <input
          ref={input}
          className="input input--sm"
          id={id}
          readOnly
          value={value ?? ''}
          placeholder="Loading…"
          aria-describedby={hint ? `${id}-hint` : undefined}
          onFocus={(event) => event.currentTarget.select()}
        />
        <button
          className="btn btn--primary btn--md"
          type="button"
          disabled={value === undefined}
          onClick={copy}
        >
          {isCopied ? 'Copied' : button}
        </button>
      </div>
      {hint && (
        <p className="dlg-hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}
