import { assignColors } from '@design-studio/editor-engine';
import type { CSSProperties } from 'react';

export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const first = [...(words[0] ?? '')][0] ?? '?';
  const last = words.length > 1 ? [...words.at(-1)!][0]! : '';
  return first + last;
}

/** The colour someone has everywhere, unless another person in the same file already uses it. */
export function personColor(id: string): number {
  return assignColors([id]).get(id)!;
}

export function Avatar({
  name,
  color,
  className = '',
  title,
}: {
  name: string;
  color: number;
  className?: string;
  title?: string;
}) {
  return (
    <span
      className={`avatar ${className}`.trim()}
      style={{ '--c': `var(--mp-${color + 1})` } as CSSProperties}
      data-tip={title}
    >
      {initials(name)}
    </span>
  );
}
