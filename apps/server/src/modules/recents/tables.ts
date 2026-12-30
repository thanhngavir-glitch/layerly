import { index, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { files, users } from '../../db/schema.js';
import { psdAssets } from '../psd-library/tables.js';

/**
 * When somebody opened a file last. The migration says that an entry is about a design file or
 * about a PSD, never about both.
 */
export const openedFiles = pgTable(
  'opened_files',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id').references(() => files.id, { onDelete: 'cascade' }),
    psdId: uuid('psd_id').references(() => psdAssets.id, { onDelete: 'cascade' }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    fileUnique: uniqueIndex('opened_files_file_unique').on(table.userId, table.fileId),
    psdUnique: uniqueIndex('opened_files_psd_unique').on(table.userId, table.psdId),
    byUser: index('opened_files_user_idx').on(table.userId, table.openedAt),
    // Deleting a file for good looks for its entries.
    byFile: index('opened_files_file_idx').on(table.fileId),
    byPsd: index('opened_files_psd_idx').on(table.psdId),
  }),
);
