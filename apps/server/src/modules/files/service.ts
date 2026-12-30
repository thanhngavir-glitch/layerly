import { desc, eq } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { files, type FileRecord, type User } from '../../db/schema.js';
import { fileRoleFor } from '../permissions/index.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export class FileService {
  constructor(private readonly db: Database) {}
  async list(userId: string): Promise<FileRecord[]> { return this.db.select().from(files).where(eq(files.ownerId, userId)).orderBy(desc(files.updatedAt)); }
  async get(id: string): Promise<FileRecord | undefined> { return (await this.db.select().from(files).where(eq(files.id, id)).limit(1))[0]; }
  /** The file, unless there is none for this person. Whatever answers somebody must ask here. */
  async getFor(user: User, id: string): Promise<FileRecord | undefined> {
    const file = UUID.test(id) ? await this.get(id) : undefined;
    return file && fileRoleFor(user, file) ? file : undefined;
  }
  async create(userId: string, name: string): Promise<FileRecord> { const rows = await this.db.insert(files).values({ ownerId: userId, name: name.trim().slice(0, 200) || 'Untitled' }).returning(); if (!rows[0]) throw new Error('File creation failed'); return rows[0]; }
  async rename(id: string, name: string): Promise<FileRecord | undefined> { const rows = await this.db.update(files).set({ name: name.trim().slice(0, 200) || 'Untitled', updatedAt: new Date() }).where(eq(files.id, id)).returning(); return rows[0]; }
  async remove(id: string): Promise<void> { await this.db.delete(files).where(eq(files.id, id)); }
}
