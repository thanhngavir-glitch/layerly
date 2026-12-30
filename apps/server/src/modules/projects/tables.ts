import { index, pgTable, text, timestamp, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { users } from '../../db/schema.js';

/** A shared folder. Everyone sees all of them until teams and roles exist. */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    /** The folder it is in. Folders at the top have none. It never changes. */
    parentId: uuid('parent_id').references((): AnyPgColumn => projects.id, {
      onDelete: 'set null',
    }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** What is in a deleted folder is hidden with it, at every depth, and comes back with it. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    nameIndex: index('projects_name_idx').on(table.name),
    parentIndex: index('projects_parent_idx').on(table.parentId),
  }),
);

export type Project = typeof projects.$inferSelect;
