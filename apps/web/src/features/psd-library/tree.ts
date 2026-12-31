import { searchKey } from '../../ui/search-key.js';
import type { PsdFile, PsdFolderSummary } from './library.js';

export type Placed = PsdFolderSummary & { depth: number };

export const byFolderName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true });

/** Every folder right after the one it is in. */
export function inOrder(folders: readonly PsdFolderSummary[]): Placed[] {
  const known = new Set(folders.map(({ id }) => id));
  const inside = new Map<string | null, PsdFolderSummary[]>();
  for (const folder of [...folders].sort(byFolderName)) {
    const parent = folder.parentId && known.has(folder.parentId) ? folder.parentId : null;
    inside.set(parent, [...(inside.get(parent) ?? []), folder]);
  }
  const from = (parent: string | null, depth: number): Placed[] =>
    (inside.get(parent) ?? []).flatMap((folder) => [
      { ...folder, depth },
      ...from(folder.id, depth + 1),
    ]);
  return from(null, 0);
}

/** The names of the folders around this one, or nothing at the top. */
export function pathOf(
  { parentId }: Pick<PsdFolderSummary, 'parentId'>,
  folders: readonly PsdFolderSummary[],
): string {
  const parent = folders.find(({ id }) => id === parentId);
  if (!parent) return '';
  const around = pathOf(parent, folders);
  return around ? `${around} / ${parent.name}` : parent.name;
}

/** Those with these words in their name, however accents and capitals were typed. */
export function named<T extends { name: string }>(all: readonly T[], query: string): T[] {
  const key = searchKey(query);
  return all.filter(({ name }) => searchKey(name).includes(key));
}

export type Whole = { folders: PsdFolderSummary[]; files: PsdFile[] };

/**
 * Folders and files with these words anywhere in the library. What is right in the folder `from`
 * is left out, because its page shows that already. What lies deeper in it comes first.
 */
export function findInLibrary({ folders, files }: Whole, query: string, from?: string): Whole {
  const parents = new Map(folders.map(({ id, parentId }) => [id, parentId]));
  const isIn = (id: string | null | undefined): boolean =>
    Boolean(id) && (id === from || isIn(parents.get(id!)));
  const sorted = <T extends { name: string }>(found: T[], parentOf: (one: T) => string | null) =>
    found
      .filter((one) => !from || parentOf(one) !== from)
      .sort((a, b) => Number(isIn(parentOf(b))) - Number(isIn(parentOf(a))) || byFolderName(a, b));
  return {
    folders: sorted(named(folders, query), ({ parentId }) => parentId).filter(
      ({ id }) => id !== from,
    ),
    files: sorted(named(files, query), ({ projectId }) => projectId),
  };
}
