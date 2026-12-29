import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { files } from '../../db/schema.js';
import { psdAssets } from '../psd-library/tables.js';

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
});
