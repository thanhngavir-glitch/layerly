import { boolean, customType, integer, pgTable, text, timestamp, uuid, bigserial, bigint, index, uniqueIndex } from 'drizzle-orm/pg-core';
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  disabled: boolean('disabled').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({ emailUnique: uniqueIndex('users_email_unique').on(table.email) }));

export const sessions = pgTable('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  tokenHash: text('token_hash').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({ tokenUnique: uniqueIndex('sessions_token_hash_unique').on(table.tokenHash), userIndex: index('sessions_user_idx').on(table.userId) }));

export const files = pgTable('files', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({ ownerIndex: index('files_owner_idx').on(table.ownerId) }));

export const docUpdates = pgTable('doc_updates', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  fileId: uuid('file_id').notNull().references(() => files.id, { onDelete: 'cascade' }),
  clientSeq: integer('client_seq').notNull(),
  bytes: bytea('bytes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({ fileOrder: index('doc_updates_file_order_idx').on(table.fileId, table.id) }));

export const docSnapshots = pgTable('doc_snapshots', {
  id: uuid('id').defaultRandom().primaryKey(),
  fileId: uuid('file_id').notNull().references(() => files.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  updateId: bigint('update_id', { mode: 'number' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({ fileLatest: index('doc_snapshots_file_latest_idx').on(table.fileId, table.createdAt) }));

export type User = typeof users.$inferSelect;
export type FileRecord = typeof files.$inferSelect;
