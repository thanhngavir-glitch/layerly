import { eq, or, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { files, psdDesigns, users, type FileRecord, type User } from '../../db/schema.js';
import { fileRoleFor } from '../permissions/index.js';

/**
 * Leaves only the files that this person may open, in any query that reads `files`. It says the same
 * as `fileRoleFor`, for lists that the database makes.
 */
export const openableBy = (userId: string): SQL =>
  or(eq(files.isPrivate, false), eq(files.ownerId, userId))!;

/** The same for files that were read already. */
export const onlyOpenable = <File extends Pick<FileRecord, 'id' | 'ownerId' | 'isPrivate'>>(
  user: Pick<User, 'id' | 'disabled'>,
  list: readonly File[],
): File[] => list.filter((file) => fileRoleFor(user, file) !== null);

/** Who may open a file, as the people who can open it see it. */
export type FileAccess = {
  isPrivate: boolean;
  owner: { id: string; name: string };
  /** The whole team saves into the PSD through this file, so it stays public. */
  belongsToPsd: boolean;
};

export class FileAccessService {
  constructor(private readonly db: Database) {}

  async of({ id, ownerId, isPrivate }: FileRecord): Promise<FileAccess> {
    const [[owner], designs] = await Promise.all([
      this.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, ownerId)),
      this.db.select({ id: psdDesigns.fileId }).from(psdDesigns).where(eq(psdDesigns.fileId, id)),
    ]);
    return { isPrivate, owner: owner!, belongsToPsd: designs.length > 0 };
  }

  /** Returns the file as it is now, or nothing when it belongs to a PSD and has to stay public. */
  async setPrivate(id: string, isPrivate: boolean): Promise<FileRecord | undefined> {
    return this.db.transaction(async (tx) => {
      // It may become the design file of a PSD at this moment. That locks the row as well.
      await tx.select({ id: files.id }).from(files).where(eq(files.id, id)).for('update');
      const designs = await tx
        .select({ id: psdDesigns.fileId })
        .from(psdDesigns)
        .where(eq(psdDesigns.fileId, id));
      if (isPrivate && designs.length > 0) return undefined;
      const [file] = await tx.update(files).set({ isPrivate }).where(eq(files.id, id)).returning();
      return file;
    });
  }
}
