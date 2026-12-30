import { asc, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { projects } from './tables.js';

/** How many folders can be inside each other, with the one at the top. */
export const MAX_DEPTH = 8;

/** The folder was deleted, or one that it is in. Becomes the answer 404, wherever it is thrown. */
export class FolderGoneError extends Error {}
/** Becomes the answer 409. */
export class TooDeepError extends Error {}
/** Why something cannot be restored. */
export const NO_WAY_BACK = 'The folder it was in is deleted, so it cannot come back.';

type Reader = Pick<Database, 'execute'>;
type Step = { id: string; name: string };

/**
 * The only place that knows what is hidden: folders that were deleted, and everything in them. A
 * folder keeps its own mark when one around it is deleted, so what was deleted on its own stays
 * deleted when the other one comes back. The list is made once for each query.
 */
export const isInSight = (folderId: SQLWrapper): SQL => sql`${folderId} NOT IN (
  WITH RECURSIVE hidden AS (
    SELECT id FROM projects WHERE deleted_at IS NOT NULL
    UNION
    SELECT inner_one.id FROM projects inner_one JOIN hidden ON inner_one.parent_id = hidden.id
  )
  SELECT id FROM hidden
)`;

/** The way to a folder from the top, with the folder itself. */
export async function wayTo(db: Reader, id: string): Promise<Step[]> {
  return [
    ...(await db.execute<Step>(sql`
      WITH RECURSIVE way AS (
        SELECT id, parent_id, name, 0 AS steps FROM projects WHERE id = ${id}
        UNION ALL
        SELECT outer_one.id, outer_one.parent_id, outer_one.name, steps + 1
        FROM projects outer_one JOIN way ON outer_one.id = way.parent_id
      )
      SELECT id, name FROM way ORDER BY steps DESC`)),
  ];
}

/** All folders in these, at every depth, deleted or not. */
export async function foldersBelow(db: Reader, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE below AS (
      SELECT id FROM projects WHERE ${inArray(sql`parent_id`, [...ids])}
      UNION
      SELECT inner_one.id FROM projects inner_one JOIN below ON inner_one.parent_id = below.id
    )
    SELECT id FROM below`);
  return [...rows].map(({ id }) => id);
}

/**
 * Makes sure that a folder can take something new, and that nobody deletes it or a folder around
 * it until the end of the transaction. Returns how deep it is, which is 1 at the top.
 */
export async function holdFolder(
  tx: Pick<Database, 'execute' | 'select'>,
  id: string,
  whenGone = 'The folder was deleted in the meantime.',
): Promise<number> {
  const way = (await wayTo(tx, id)).map((step) => step.id);
  // Always in the same order, so that nobody waits for each other forever.
  const held = await tx
    .select({ deletedAt: projects.deletedAt })
    .from(projects)
    .where(inArray(projects.id, way))
    .orderBy(asc(projects.id))
    .for('share');
  const isThere = way.length > 0 && held.length === way.length;
  if (!isThere || held.some(({ deletedAt }) => deletedAt))
    throw new FolderGoneError(whenGone);
  return way.length;
}
