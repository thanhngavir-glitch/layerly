import type { PsdChange, PsdChangeKind } from '@design-studio/psd-io';
import type { Comparison } from './plane-links.js';

/** What stands between the names of the folders and the layer. */
const SEPARATOR = ' / ';
/** Kinds with another picture than before. */
export const HAS_PICTURES: readonly PsdChangeKind[] = [
  ...(['text', 'picture', 'added', 'removed', 'look'] as const),
];

export type ChangeGroup = {
  /** The top folder. Missing for what is in none. */
  folder?: string;
  /** Each with its position in the whole list, and its name inside of the folder. */
  items: { at: number; change: PsdChange }[];
};

/** Puts the changes of each top folder together, in the order in which the folders come up. */
export function groupsOf(changes: readonly PsdChange[]): ChangeGroup[] {
  const topOf = (layer: string) => layer.split(SEPARATOR, 1)[0]!;
  const folders = new Set(
    changes.flatMap(({ layer }) => (layer.includes(SEPARATOR) ? [topOf(layer)] : [])),
  );
  const groups = new Map<string | undefined, ChangeGroup>();
  changes.forEach((change, at) => {
    const { layer } = change;
    const top = topOf(layer);
    // A folder that changed itself comes with what is in it.
    const folder = folders.has(top) ? top : undefined;
    const name = layer === top ? layer : layer.slice(top.length + SEPARATOR.length);
    if (!groups.has(folder)) groups.set(folder, { folder, items: [] });
    groups.get(folder)!.items.push({ at, change: { ...change, layer: name } });
  });
  return [...groups.values()];
}

/** The same choice with these changes in it, or without them. */
export function choose(
  chosen: ReadonlySet<number>,
  positions: readonly number[],
  isChosen: boolean,
): ReadonlySet<number> {
  const next = new Set(chosen);
  for (const at of positions) next[isChosen ? 'add' : 'delete'](at);
  return next;
}

/** Leaves out what was not sent, and its pictures. Everything stays when nobody chose. */
export function sentOnly(
  comparison: Comparison,
  parentsOf: (nodeId: number) => readonly { id: number }[],
): Comparison {
  if (!comparison.chosen) return comparison;
  const changes = comparison.chosen.map((at) => comparison.changes[at]!);
  const idsOf = (kinds: readonly PsdChangeKind[]) =>
    new Set(changes.filter(({ kind }) => kinds.includes(kind)).map(({ nodeId }) => nodeId));
  const redrawn = idsOf(HAS_PICTURES);
  // A new folder is one change, whatever is in it.
  const added = idsOf(['added']);
  const pictures = comparison.pictures.filter(
    (id) => redrawn.has(id) || parentsOf(id).some((parent) => added.has(parent.id)),
  );
  return { ...comparison, changes, pictures, more: 0 };
}

/** How many changes nobody sent to the developer. */
export const unsentCount = ({ chosen, changes, more }: Comparison) =>
  chosen ? changes.length + more - chosen.length : 0;
