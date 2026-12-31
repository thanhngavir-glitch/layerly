import { and, eq, gt, inArray, isNotNull, notExists, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { psdAssets } from '../psd-library/tables.js';
import { planeChanges, planeConnection, planeLinks } from './tables.js';

/** The version that whoever does the task has. Empty while nobody does it. */
export const versionInUse = sql<number | null>`CASE
  WHEN ${planeLinks.takenVersion} IS NULL THEN NULL
  WHEN ${planeLinks.replacedAt} > ${planeLinks.takenAt} THEN ${planeLinks.replacedVersion}
  ELSE ${planeLinks.takenVersion} END`;

/**
 * Which of these PSDs are newer than the version somebody has for a task, without anybody having
 * said so there. This only reads what is known, because it is asked for whole folders.
 */
export async function pendingChanges(
  db: Database,
  assetIds: readonly string[],
): Promise<Set<string>> {
  if (assetIds.length === 0) return new Set();
  const isSent = and(
    eq(planeChanges.code, planeLinks.code),
    eq(planeChanges.toVersion, psdAssets.version),
    isNotNull(planeChanges.sentAt),
  );
  const rows = await db
    .selectDistinct({ id: psdAssets.id })
    .from(planeLinks)
    .innerJoin(psdAssets, eq(psdAssets.id, planeLinks.psdId))
    .innerJoin(planeConnection, eq(planeConnection.workspaceId, planeLinks.workspaceId))
    .where(
      and(
        inArray(psdAssets.id, [...assetIds]),
        sql`${planeLinks.taskStatus} ->> 'stateGroup' <> 'cancelled'`,
        gt(psdAssets.version, versionInUse),
        notExists(db.select({ id: planeChanges.id }).from(planeChanges).where(isSent)),
      ),
    );
  return new Set(rows.map(({ id }) => id));
}
