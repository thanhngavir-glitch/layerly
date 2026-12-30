import {
  boolean,
  customType,
  doublePrecision,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  bigserial,
  bigint,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { commentNoticesTable, commentsTable } from './comment-tables.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** What somebody is in the team. Who runs the app is an admin on top of that. */
export type TeamRole = 'boss' | 'lead' | 'dev' | 'art';
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    disabled: boolean('disabled').notNull().default(false),
    isAdmin: boolean('is_admin').notNull().default(false),
    role: text('role').$type<TeamRole>().notNull().default('art'),
    /** Up to when this person has seen what was saved in the library. */
    reviewsSeenAt: timestamp('reviews_seen_at', { withTimezone: true }),
    passwordHash: text('password_hash'),
    /** The user ID at the SSO of VTC. Text, because it can be larger than a number in JavaScript. */
    vtcUserId: text('vtc_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    emailUnique: uniqueIndex('users_email_unique').on(table.email),
    vtcUserUnique: uniqueIndex('users_vtc_user_id_unique').on(table.vtcUserId),
  }),
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenUnique: uniqueIndex('sessions_token_hash_unique').on(table.tokenHash),
    userIndex: index('sessions_user_idx').on(table.userId),
  }),
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenUnique: uniqueIndex('password_reset_tokens_hash_unique').on(table.tokenHash),
  }),
);

export const files = pgTable(
  'files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Only the owner can open it. Everybody with an account and the link can open the others. */
    isPrivate: boolean('is_private').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ ownerIndex: index('files_owner_idx').on(table.ownerId) }),
);

export const docUpdates = pgTable(
  'doc_updates',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    clientSeq: integer('client_seq').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ fileOrder: index('doc_updates_file_order_idx').on(table.fileId, table.id) }),
);

export const docSnapshots = pgTable(
  'doc_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    updateId: bigint('update_id', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    fileLatest: index('doc_snapshots_file_latest_idx').on(table.fileId, table.createdAt),
  }),
);

/** A pin on a page. With a node it follows that node; `x` and `y` are where it was last seen. */
export const commentThreads = pgTable(
  'comment_threads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    pageId: text('page_id').notNull(),
    nodeId: text('node_id'),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    nodeX: doublePrecision('node_x'),
    nodeY: doublePrecision('node_y'),
    /** Grows with every change, so that news arriving out of order can be told apart. */
    revision: integer('revision').notNull().default(1),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ fileIndex: index('comment_threads_file_idx').on(table.fileId, table.createdAt) }),
);

export type { Mention } from './comment-tables.js';
const userId = () => users.id;
export const comments = commentsTable('comments', () => commentThreads.id, userId);
export const notifications = commentNoticesTable('notifications', () => comments.id, userId);

export type User = typeof users.$inferSelect;
export type FileRecord = typeof files.$inferSelect;

export * from '../modules/projects/tables.js';
export * from '../modules/psd-library/tables.js';
export * from '../modules/psd-designs/tables.js';
export * from '../modules/psd-effects/tables.js';
export * from '../modules/plane/tables.js';
export * from '../modules/recents/tables.js';
