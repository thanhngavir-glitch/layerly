import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { projects, type Project } from './tables.js';
import {
  foldersBelow,
  holdFolder,
  isInSight,
  MAX_DEPTH,
  NO_WAY_BACK,
  TooDeepError,
  wayTo,
} from './tree.js';

const cleanName = (name: string) => name.normalize('NFC').trim().slice(0, 200) || 'Untitled folder';

export class ProjectService {
  constructor(private readonly db: Database) {}

  /** Folders at every depth. */
  async list(): Promise<Project[]> {
    return this.db
      .select()
      .from(projects)
      .where(isInSight(projects.id))
      .orderBy(asc(projects.name));
  }

  async get(id: string): Promise<Project | undefined> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), isInSight(projects.id)));
    return rows[0];
  }

  /** The folders right in this one, which has to be there itself. */
  async inFolder(parentId: string): Promise<Project[]> {
    return this.db
      .select()
      .from(projects)
      .where(and(eq(projects.parentId, parentId), isNull(projects.deletedAt)))
      .orderBy(asc(projects.name));
  }

  /** The folders that this one is in, the outermost first. */
  async around(id: string): Promise<{ id: string; name: string }[]> {
    return (await wayTo(this.db, id)).slice(0, -1);
  }

  /** All folders in this one, at every depth, deleted or not. */
  async below(id: string): Promise<string[]> {
    return foldersBelow(this.db, [id]);
  }

  /** Finds a folder that was deleted itself, for bringing it back. */
  async getDeleted(id: string): Promise<Project | undefined> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), isNotNull(projects.deletedAt)));
    return rows[0];
  }

  async create(userId: string, name: string, parentId: string | null = null): Promise<Project> {
    return this.db.transaction(async (tx) => {
      if (parentId && (await holdFolder(tx, parentId)) >= MAX_DEPTH)
        throw new TooDeepError(`Folders can be up to ${MAX_DEPTH} levels deep.`);
      const rows = await tx
        .insert(projects)
        .values({ name: cleanName(name), parentId, createdBy: userId })
        .returning();
      return rows[0]!;
    });
  }

  async rename(id: string, name: string): Promise<Project> {
    return this.update(id, { name: cleanName(name) });
  }

  async remove(id: string): Promise<void> {
    await this.db
      .update(projects)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(projects.id, id), isNull(projects.deletedAt)));
  }

  /** Only possible while the folder it was in is there. */
  async restore({ id, parentId }: Project): Promise<Project> {
    return this.db.transaction(async (tx) => {
      if (parentId) await holdFolder(tx, parentId, NO_WAY_BACK);
      return this.update(id, { deletedAt: null }, tx);
    });
  }

  private async update(
    id: string,
    change: Partial<Project>,
    db: Pick<Database, 'update'> = this.db,
  ): Promise<Project> {
    const rows = await db
      .update(projects)
      .set({ ...change, updatedAt: new Date() })
      .where(eq(projects.id, id))
      .returning();
    return rows[0]!;
  }
}
