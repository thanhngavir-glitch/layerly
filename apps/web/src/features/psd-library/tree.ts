import type { PsdFolderSummary } from './library.js';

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
