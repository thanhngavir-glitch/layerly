import type { StyledRange, TextRunStyle } from '@design-studio/document';

/** Changes the text that some styles belong to. New characters look like the one before them. */
export function spliceRanges(
  ranges: readonly StyledRange[],
  start: number,
  end: number,
  inserted: number,
): StyledRange[] {
  const shift = inserted - (end - start);
  /** Whatever replaces the selected characters belongs to the range that ends or goes on there. */
  const endAt = (at: number) => (at < start ? at : at >= end ? at + shift : start + inserted);
  const startAt = (at: number) => {
    if (at === 0 || at < start) return at;
    return at >= end ? at + shift : start + inserted;
  };
  return ranges
    .map((range) => ({ ...range, start: startAt(range.start), end: endAt(range.end) }))
    .filter((range) => range.end > range.start);
}

/** Styles some characters. A key set to undefined follows the layer again. */
export function styleRanges(
  ranges: readonly StyledRange[],
  { start, end }: { start: number; end: number },
  style: Partial<Record<keyof TextRunStyle, unknown>>,
): StyledRange[] {
  const edges = new Set([start, end, ...ranges.flatMap((range) => [range.start, range.end])]);
  const cuts = [...edges].sort((a, b) => a - b);
  const result: StyledRange[] = [];
  cuts.slice(0, -1).forEach((from, index) => {
    const to = cuts[index + 1]!;
    const known = ranges.find((range) => range.start <= from && range.end >= to)?.style ?? {};
    const isInside = from >= start && to <= end;
    const next = Object.fromEntries(
      Object.entries(isInside ? { ...known, ...style } : known).filter(([, value]) => value !== undefined),
    ) as TextRunStyle;
    if (Object.keys(next).length === 0) return;
    const last = result.at(-1);
    if (last?.end === from && isSameStyle(last.style, next)) last.end = to;
    else result.push({ start: from, end: to, style: next });
  });
  return result;
}

function isSameStyle(a: TextRunStyle, b: TextRunStyle): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof TextRunStyle>;
  return [...keys].every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}
