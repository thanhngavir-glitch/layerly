import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { holdFolder } from '../projects/index.js';
import { numbered, unlessTaken } from './names.js';
import { psdAssets, type PsdAsset } from './tables.js';
import { isThere } from './team.js';

export type Move = {
  ids: readonly string[];
  folderId: string;
  /** What happens to files whose name is in use there. */
  onConflict?: 'keep-both' | 'skip';
  /** Whether this person may take a file out of the folder it is in. */
  mayMove: (file: PsdAsset) => boolean;
};
export type MoveResult =
  /** The names that are in use there. Nothing was moved. */
  | { taken: string[] }
  | {
      moved: PsdAsset[];
      /** These stayed where they were, because their names are in use. */
      skipped: PsdAsset[];
      /** The folders they came from. */
      from: string[];
    };

const TRIES = 10;

export async function moveFiles(db: Database, move: Move): Promise<MoveResult> {
  for (let round = 0; round < TRIES; round += 1) {
    // An upload can take a name between looking and writing. Then all of it is done once more.
    const result = await unlessTaken(() => tryToMove(db, move));
    if (result) return result;
  }
  throw new Error(`No free names were found for files in folder ${move.folderId}`);
}

function tryToMove(db: Database, { ids, folderId, onConflict, mayMove }: Move): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    // One after the other, because two of them could want each other's names.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`names in ${folderId}`}, 0))`,
    );
    await holdFolder(tx, folderId);
    // What was deleted or hidden in the meantime stays as it is.
    const found = await tx
      .select()
      .from(psdAssets)
      .where(and(inArray(psdAssets.id, [...ids]), isThere))
      .orderBy(asc(psdAssets.id))
      .for('update');
    const files = found.filter((file) => file.projectId !== folderId && mayMove(file));
    const there = await tx
      .select({ name: psdAssets.name })
      .from(psdAssets)
      .where(and(eq(psdAssets.projectId, folderId), isNull(psdAssets.deletedAt)));

    const used = new Set(there.map(({ name }) => name));
    const taken: PsdAsset[] = [];
    const names = new Map<string, string>();
    for (const file of files) {
      if (used.has(file.name)) taken.push(file);
      else names.set(file.id, file.name);
      used.add(file.name);
    }
    if (taken.length > 0 && !onConflict) return { taken: taken.map(({ name }) => name) };
    if (onConflict === 'keep-both')
      for (const { id, name } of taken) {
        let number = 2;
        while (used.has(numbered(name, number))) number += 1;
        names.set(id, numbered(name, number));
        used.add(numbered(name, number));
      }

    const moved: PsdAsset[] = [];
    for (const [id, name] of names)
      moved.push(
        ...(await tx
          .update(psdAssets)
          .set({ projectId: folderId, name })
          .where(eq(psdAssets.id, id))
          .returning()),
      );
    const from = new Set(files.filter(({ id }) => names.has(id)).map((file) => file.projectId));
    return { moved, skipped: taken.filter(({ id }) => !names.has(id)), from: [...from] };
  });
}
