import { and, asc, eq, exists, inArray, isNotNull, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { psdAssets } from '../psd-library/tables.js';
import { planeChanges, planeConnection, planeLinks } from './tables.js';
import { byWorkTask, inUse, isCancelled, peopleOf } from './work-tasks.js';

/**
 * Which of these PSDs are newer than the version somebody else has for a task, without anybody
 * having said so there. This only reads what is known, because it is asked for whole folders.
 */
export async function pendingChanges(
  db: Database,
  assetIds: readonly string[],
  userName: string,
): Promise<Set<string>> {
  if (assetIds.length === 0) return new Set();
  const sent = and(
    eq(planeChanges.code, planeLinks.code),
    eq(planeChanges.toVersion, psdAssets.version),
    isNotNull(planeChanges.sentAt),
  );
  const rows = await db
    .select({
      link: planeLinks,
      version: psdAssets.version,
      isSent: exists(
        db.select({ id: planeChanges.id }).from(planeChanges).where(sent),
      ) as SQL<boolean>,
    })
    .from(planeLinks)
    .innerJoin(psdAssets, eq(psdAssets.id, planeLinks.psdId))
    .innerJoin(planeConnection, eq(planeConnection.workspaceId, planeLinks.workspaceId))
    .where(and(inArray(psdAssets.id, [...assetIds]), isNotNull(planeLinks.taskStatus)))
    .orderBy(asc(planeLinks.createdAt));
  const groups = byWorkTask(rows.map(({ link, ...more }) => ({ ...link, ...more })));
  const pending = groups.filter((group) => {
    const [link] = group as [(typeof group)[number]];
    return (
      !isCancelled(link) &&
      (inUse(link) ?? link.version) < link.version &&
      !group.some(({ isSent }) => isSent) &&
      peopleOf(link, userName).tells.length > 0
    );
  });
  return new Set(pending.map(([link]) => link!.psdId!));
}
