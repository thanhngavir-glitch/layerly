export type Selection = {
  ids: ReadonlySet<string>;
  /** Where a range with Shift begins. */
  start?: string;
};
export const NOTHING: Selection = { ids: new Set() };
export type Keys = { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean };

/** What is selected after a click, with the keys that people know from their computer. */
export function select(
  { ids, start }: Selection,
  id: string,
  order: readonly string[],
  keys?: Keys,
): Selection {
  const from = start === undefined ? -1 : order.indexOf(start);
  if (keys?.shiftKey && from >= 0) {
    const [first, last] = [from, order.indexOf(id)].sort((a, b) => a - b);
    return { ids: new Set(order.slice(first, last! + 1)), start };
  }
  if (keys?.metaKey || keys?.ctrlKey) return toggle({ ids }, id);
  return { ids: new Set([id]), start: id };
}

export function toggle({ ids }: Selection, id: string): Selection {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return { ids: next, start: id };
}
