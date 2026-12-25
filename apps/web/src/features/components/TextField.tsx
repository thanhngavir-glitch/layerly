import { useState } from 'react';

/** Edits a text of a panel. Enter and leaving the field keep it, Escape does not. */
export function TextField({
  label,
  value,
  onCommit,
}: {
  label: string;
  /** Undefined when the selected layers have different ones. */
  value: string | undefined;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <span className="field field--text">
      <input
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        placeholder={value === undefined ? 'Mixed' : undefined}
        value={draft ?? value ?? ''}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== undefined && draft !== value) onCommit(draft);
          setDraft(undefined);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key !== 'Escape') return;
          // Leaving the field would keep the text, so it has to be forgotten first.
          setDraft(undefined);
        }}
      />
    </span>
  );
}
