import type { Baseline } from '@design-studio/psd-design';
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { files, users } from '../../db/schema.js';
import { psdAssets } from '../psd-library/tables.js';

/** Written down before a version is made, so that nothing is unclear when the server stops. */
export type PendingSave = { hash: string; baseline: Baseline; userId: string };

/** The one design file that belongs to a PSD. The whole team works in it. */
export const psdDesigns = pgTable(
  'psd_designs',
  {
    assetId: uuid('asset_id')
      .primaryKey()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    /** The content the design is based on. It stays, also when its version is cleaned up. */
    baseHash: text('base_hash').notNull(),
    baseVersion: integer('base_version').notNull(),
    /** What the design and that content have in common. Everything else is not saved yet. */
    baseline: jsonb('baseline').$type<Baseline>().notNull(),
    pending: jsonb('pending').$type<PendingSave>(),
    savedBy: uuid('saved_by').references(() => users.id, { onDelete: 'set null' }),
    savedAt: timestamp('saved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    fileUnique: uniqueIndex('psd_designs_file_unique').on(table.fileId),
    byBase: index('psd_designs_base_idx').on(table.baseHash),
  }),
);

export type PsdDesign = typeof psdDesigns.$inferSelect;
