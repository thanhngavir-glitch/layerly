import { integer, pgTable, text } from 'drizzle-orm/pg-core';

/** The Plane of this server. The key of the row is always 1, so there is never a second one. */
export const planeConnection = pgTable('plane_connection', {
  id: integer('id').primaryKey().default(1),
  address: text('address').notNull(),
  encryptedKey: text('encrypted_key').notNull(),
  /** It never changes, while a slug can go to another workspace. */
  workspaceId: text('workspace_id').notNull(),
});
