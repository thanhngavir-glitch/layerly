import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../../db/schema.js';
import { projects } from '../projects/tables.js';

export type PsdStatus = 'queued' | 'processing' | 'ready' | 'failed';

export const psdAssets = pgTable(
  'psd_assets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** The SHA-256 of the original file, which is its name in the blob store. */
    hash: text('hash').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    status: text('status').$type<PsdStatus>().notNull().default('queued'),
    /** Why the file could not be processed, written for the person who uploaded it. */
    error: text('error'),
    /** How often processing was started. A file that takes the server down is not tried forever. */
    attempts: integer('attempts').notNull().default(0),
    width: integer('width'),
    height: integer('height'),
    layerCount: integer('layer_count'),
    groupCount: integer('group_count'),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    nameUnique: uniqueIndex('psd_assets_name_unique')
      .on(table.projectId, table.name)
      .where(sql`${table.deletedAt} IS NULL`),
    queue: index('psd_assets_queue_idx').on(table.status, table.updatedAt),
    byHash: index('psd_assets_hash_idx').on(table.hash),
  }),
);

export const psdLayers = pgTable(
  'psd_layers',
  {
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    /** The number of the layer in the manifest. */
    nodeId: integer('node_id').notNull(),
    parentId: integer('parent_id'),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    /** The PNG of the layer. Groups and layers nothing can be seen of have none. */
    pictureHash: text('picture_hash'),
  },
  (table) => ({ key: primaryKey({ columns: [table.assetId, table.nodeId] }) }),
);

export type PsdAsset = typeof psdAssets.$inferSelect;
export type PsdLayer = typeof psdLayers.$inferSelect;
