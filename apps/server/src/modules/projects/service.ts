import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { projects, type Project } from './tables.js';

const cleanName = (name: string) => name.normalize('NFC').trim().slice(0, 200) || 'Untitled folder';

export class ProjectService {
  constructor(private readonly db: Database) {}

  async list(): Promise<Project[]> {
    return this.db
      .select()
      .from(projects)
      .where(isNull(projects.deletedAt))
      .orderBy(asc(projects.name));
  }

  async get(id: string): Promise<Project | undefined> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), isNull(projects.deletedAt)));
    return rows[0];
  }

  /** Finds a folder that was deleted, for bringing it back. */
  async getDeleted(id: string): Promise<Project | undefined> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), isNotNull(projects.deletedAt)));
    return rows[0];
  }

  async create(userId: string, name: string): Promise<Project> {
    const rows = await this.db
      .insert(projects)
      .values({ name: cleanName(name), createdBy: userId })
      .returning();
    return rows[0]!;
  }

  async rename(id: string, name: string): Promise<Project> {
    return this.update(id, { name: cleanName(name) });
  }

  async remove(id: string): Promise<void> {
    await this.update(id, { deletedAt: new Date() });
  }

  async restore(id: string): Promise<Project> {
    return this.update(id, { deletedAt: null });
  }

  private async update(id: string, change: Partial<Project>): Promise<Project> {
    const rows = await this.db
      .update(projects)
      .set({ ...change, updatedAt: new Date() })
      .where(eq(projects.id, id))
      .returning();
    return rows[0]!;
  }
}
