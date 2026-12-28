import type { EffectFacts, EffectKind, EffectLook, FileRole } from '@design-studio/effects';
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../../db/schema.js';
import { psdAssets } from '../psd-library/tables.js';

/** Animated effects that lie on a PSD. They belong to the file, whichever version it has. */
export const psdEffects = pgTable(
  'psd_effects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => psdAssets.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<EffectKind>().notNull(),
    name: text('name').notNull(),
    look: jsonb('look').$type<EffectLook>().notNull(),
    facts: jsonb('facts').$type<EffectFacts>().notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** It can be brought back for a while. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({ assetIndex: index('psd_effects_asset_idx').on(table.assetId) }),
);

/** What an effect is made of, exactly as it was added. Several effects can share a content. */
export const psdEffectFiles = pgTable(
  'psd_effect_files',
  {
    effectId: uuid('effect_id')
      .notNull()
      .references(() => psdEffects.id, { onDelete: 'cascade' }),
    place: integer('place').notNull(),
    role: text('role').$type<FileRole>().notNull(),
    name: text('name').notNull(),
    hash: text('hash').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    type: text('type').notNull(),
  },
  (table) => ({
    key: primaryKey({ columns: [table.effectId, table.place] }),
    hashIndex: index('psd_effect_files_hash_idx').on(table.hash),
  }),
);
export type PsdEffect = typeof psdEffects.$inferSelect;
