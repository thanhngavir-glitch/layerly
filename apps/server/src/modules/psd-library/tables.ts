import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { commentNoticesTable, commentsTable } from '../../db/comment-tables.js';
import { users } from '../../db/schema.js';
import { projects } from '../projects/tables.js';
import type { StoredFingerprint } from './worker.js';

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
    /** The number of the version everybody sees. */
    version: integer('version').notNull().default(1),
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

/**
 * How a version came here: by the upload button, from a linked file, from the history, or from
 * the design file that belongs to the PSD.
 */
export type VersionSource = 'upload' | 'computer' | 'restore' | 'design';

export const psdVersions = pgTable(
  'psd_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    hash: text('hash').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    source: text('source').$type<VersionSource>().notNull(),
    /** The number of the version that was brought back. */
    restoredFrom: integer('restored_from'),
    /** It was not made from the newest version, so it was kept next to it. */
    isConflict: boolean('is_conflict').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set on the one version of a file that somebody picked last. */
    pickedAt: timestamp('picked_at', { withTimezone: true }),
    pickedBy: uuid('picked_by').references(() => users.id, { onDelete: 'set null' }),
    /** Another version was picked, so this one is deleted then. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (table) => ({
    numberUnique: uniqueIndex('psd_versions_number_unique').on(table.assetId, table.number),
    pickedUnique: uniqueIndex('psd_versions_picked_unique')
      .on(table.assetId)
      .where(sql`${table.pickedAt} IS NOT NULL`),
    byHash: index('psd_versions_hash_idx').on(table.hash),
  }),
);

/**
 * What a file had in versions that are deleted, without the content. A computer that was off for
 * long may still have one of them, and what it has is not new then.
 */
export const psdPastContents = pgTable(
  'psd_past_contents',
  {
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    hash: text('hash').notNull(),
    /** Tells whether a file was made from it. Only there when computers follow the file. */
    fingerprint: jsonb('fingerprint').$type<StoredFingerprint>(),
  },
  (table) => ({ key: primaryKey({ columns: [table.assetId, table.hash] }) }),
);

/**
 * How the layers were in versions that are deleted, for tasks somebody took with one of them. It is
 * in the database because everything else of the version is gone and cannot be made again.
 */
export const psdVersionLayers = pgTable(
  'psd_version_layers',
  {
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    /** Of the version. */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    /** JSON as text, because names of layers may have signs in them that `jsonb` refuses. */
    layers: text('layers'),
  },
  (table) => ({ key: primaryKey({ columns: [table.assetId, table.number] }) }),
);

/** Content that may have to leave the storage. It stays here until that is done. */
export const psdUnusedContents = pgTable('psd_unused_contents', {
  hash: text('hash').primaryKey(),
});

/** Files on computers that follow a file of the library. Where they are is never sent here. */
export const psdLinks = pgTable(
  'psd_links',
  {
    /** Made by the browser that keeps the link. */
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    /** What the computer and the library had in common last. That version stays for the link. */
    hash: text('hash'),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    byAsset: index('psd_links_asset_idx').on(table.assetId),
    byUser: index('psd_links_user_idx').on(table.userId),
  }),
);

/** Who is working on a file in Photoshop. */
export const psdEdits = pgTable(
  'psd_edits',
  {
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    activeAt: timestamp('active_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ key: primaryKey({ columns: [table.assetId, table.userId] }) }),
);

export type NoticeKind = 'version' | 'conflict';

/** The latest news of each kind about a file, for the people who follow it. */
export const psdNotices = pgTable(
  'psd_notices',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<NoticeKind>().notNull(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => psdVersions.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (table) => ({ key: primaryKey({ columns: [table.userId, table.assetId, table.kind] }) }),
);

/**
 * What people want to have changed in a version. It lives next to the version and never in the
 * file. It goes away with the version. One that is not resolved keeps the version, as long as no
 * other version was picked.
 */
export const psdCommentThreads = pgTable(
  'psd_comment_threads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => psdVersions.id, { onDelete: 'cascade' }),
    /** The place in the picture, as a share of its width and height. Empty for the whole picture. */
    x: doublePrecision('x'),
    y: doublePrecision('y'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    byVersion: index('psd_comment_threads_version_idx').on(table.versionId, table.createdAt),
  }),
);
export const psdComments = commentsTable(
  'psd_comments',
  () => psdCommentThreads.id,
  () => users.id,
);
export const psdCommentNotices = commentNoticesTable(
  'psd_comment_notices',
  () => psdComments.id,
  () => users.id,
);

export type PsdVersion = typeof psdVersions.$inferSelect;
export type PsdAsset = typeof psdAssets.$inferSelect;
export type PsdLayer = typeof psdLayers.$inferSelect;
