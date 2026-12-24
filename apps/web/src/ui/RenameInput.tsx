import { useRef } from 'react';

/** Edits a name in place. Enter and leaving the field keep the text, Escape does not. */
export function RenameInput({
  value,
  label,
  className,
  onDone,
}: {
  value: string;
  label: string;
  className: string;
  onDone: (name: string | undefined) => void;
}) {
  const isDone = useRef(false);
  const finish = (name?: string) => {
    if (isDone.current) return;
    isDone.current = true;
    const next = name?.trim();
    onDone(next && next !== value ? next : undefined);
  };
  return (
    <input
      className={className}
      aria-label={label}
      defaultValue={value}
      autoFocus
      autoComplete="off"
      spellCheck={false}
      maxLength={200}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => finish(event.currentTarget.value)}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') finish(event.currentTarget.value);
        if (event.key === 'Escape') finish();
      }}
    />
  );
}
