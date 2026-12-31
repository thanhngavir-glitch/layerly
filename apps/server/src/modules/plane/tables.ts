import { integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { files, users } from '../../db/schema.js';
import { psdAssets } from '../psd-library/tables.js';
import type { ChosenChange } from './chosen-changes.js';
import type { TaskStatus } from './client.js';

/** Rows from before Plane could name another task than the linked one do not say which it is. */
type KnownStatus = Omit<TaskStatus, TaskField> & Partial<Pick<TaskStatus, TaskField>>;
type TaskField = 'id' | 'key' | 'name' | 'url';

/** The Plane of this server. The key of the row is always 1, so there is never a second one. */
export const planeConnection = pgTable('plane_connection', {
  id: integer('id').primaryKey().default(1),
  address: text('address').notNull(),
  encryptedKey: text('encrypted_key').notNull(),
  /** It never changes, while a slug can go to another workspace. */
  workspaceId: text('workspace_id').notNull(),
});

/**
 * A link between a task of Plane and a frame of a file, or a PSD. The migration says that it is
 * one of the two and that a task is linked to it once.
 */
export const planeLinks = pgTable('plane_links', {
  /** The end of the short link. */
  code: text('code').primaryKey(),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'cascade' }),
  nodeId: text('node_id'),
  psdId: uuid('psd_id').references(() => psdAssets.id, { onDelete: 'cascade' }),
  taskId: text('task_id').notNull(),
  taskKey: text('task_key').notNull(),
  taskName: text('task_name').notNull(),
  /** Only ever what Plane said. */
  taskUrl: text('task_url'),
  /** Needed to remove the link. Empty as long as Plane has not confirmed it. */
  planeLinkId: text('plane_link_id'),
  workspaceId: text('workspace_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // Only for PSDs from here on.
  /** What Plane said last about the work, and on which task. Empty when it cannot say that. */
  taskStatus: jsonb('task_status').$type<KnownStatus>(),
  /** When that was asked. Whatever happened to the task later is not known yet. */
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  /** The version that was there when somebody started with the task. Empty while nobody has. */
  takenVersion: integer('taken_version'),
  takenAt: timestamp('taken_at', { withTimezone: true }),
  /** The version somebody said they put in place last. It counts when it is later than the start. */
  replacedVersion: integer('replaced_version'),
  replacedAt: timestamp('replaced_at', { withTimezone: true }),
  replacedBy: uuid('replaced_by').references(() => users.id, { onDelete: 'set null' }),
});

/**
 * Changes of a PSD that were sent to a task, once for each version. The row is there before Plane
 * hears of it, so that sending again after a lost answer cannot make a second comment.
 */
export const planeChanges = pgTable(
  'plane_changes',
  {
    id: uuid('id').primaryKey(),
    code: text('code')
      .notNull()
      .references(() => planeLinks.code, { onDelete: 'cascade' }),
    fromVersion: integer('from_version').notNull(),
    toVersion: integer('to_version').notNull(),
    /** Empty as long as Plane has not confirmed it. */
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** The comment. Only ever what Plane said. */
    url: text('url'),
    /** What of the changes was sent. Empty for rows from when everything was. */
    chosen: jsonb('chosen').$type<ChosenChange[]>(),
  },
  (table) => ({
    versionUnique: uniqueIndex('plane_changes_version_unique').on(table.code, table.toVersion),
  }),
);
