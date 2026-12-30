import { and, desc, eq, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { files, users, type FileRecord, type User } from '../../db/schema.js';
import type { roleFor } from '../permissions/index.js';
import type { PsdLibrary } from '../psd-library/index.js';
import type { PsdAsset } from '../psd-library/tables.js';
import { openedFiles } from './tables.js';

/** So many files are remembered for each person. Older ones are forgotten. */
export const MOST_REMEMBERED = 300;

export type Opened = { fileId: string } | { psdId: string };
type Person = { id: string; name: string };
export type RecentFile = { openedAt: Date; maker: Person | null } & (
  | { file: FileRecord }
  | { psd: PsdAsset }
);

/** What people have opened, each for themselves. */
export class Recents {
  constructor(
    private readonly db: Database,
    private readonly library: PsdLibrary,
    private readonly role: typeof roleFor,
  ) {}

  /** The caller has checked that this person may open it. */
  async remember(userId: string, opened: Opened): Promise<void> {
    const openedAt = new Date();
    const isFile = 'fileId' in opened;
    await this.db
      .insert(openedFiles)
      .values({ userId, ...opened, openedAt })
      .onConflictDoUpdate({
        target: [openedFiles.userId, isFile ? openedFiles.fileId : openedFiles.psdId],
        set: { openedAt },
      });
    const oldestKept = this.db
      .select({ openedAt: openedFiles.openedAt })
      .from(openedFiles)
      .where(eq(openedFiles.userId, userId))
      .orderBy(desc(openedFiles.openedAt))
      .offset(MOST_REMEMBERED - 1)
      .limit(1);
    await this.db
      .delete(openedFiles)
      .where(and(eq(openedFiles.userId, userId), lt(openedFiles.openedAt, sql`(${oldestKept})`)));
  }

  async forget(userId: string, opened: Opened): Promise<void> {
    const isTarget =
      'fileId' in opened
        ? eq(openedFiles.fileId, opened.fileId)
        : eq(openedFiles.psdId, opened.psdId);
    await this.db.delete(openedFiles).where(and(eq(openedFiles.userId, userId), isTarget));
  }

  /**
   * What somebody opened and can still open, the last one first. It takes the same few queries
   * for one entry and for all of them.
   */
  async list(user: User): Promise<RecentFile[]> {
    // The one place that decides which of the opened design files are in the list. The entry of any
    // other file stays, so that it is back as soon as this is true again. For now everyone with an
    // account can open every design file.
    const isShown = isNotNull(files.id);
    const entries = await this.db
      .select({
        psdId: openedFiles.psdId,
        openedAt: openedFiles.openedAt,
        file: files,
        owner: { id: users.id, name: users.name },
      })
      .from(openedFiles)
      .leftJoin(files, and(eq(files.id, openedFiles.fileId), isShown))
      .leftJoin(users, eq(users.id, files.ownerId))
      .where(eq(openedFiles.userId, user.id))
      .orderBy(desc(openedFiles.openedAt))
      .limit(MOST_REMEMBERED);
    const found = await this.library.getAll(entries.flatMap(({ psdId }) => psdId ?? []));
    const psds = new Map(
      found
        .filter(({ projectId }) => this.role(user, { id: projectId }) !== null)
        .map((psd) => [psd.id, psd]),
    );
    const names = await this.library.team.names([...psds.values()].map((psd) => psd.uploadedBy));
    return entries.flatMap(({ psdId, openedAt, file, owner }): RecentFile[] => {
      if (file) return [{ openedAt, file, maker: owner }];
      const psd = psds.get(psdId ?? '');
      return psd ? [{ openedAt, psd, maker: names.get(psd.uploadedBy ?? '') ?? null }] : [];
    });
  }
}
