import { loadEnv, requireEnv } from '../../env.mjs';
import { closeDatabase, createDatabase, migrateDatabase } from './index.js';

loadEnv();
const { db, sql } = createDatabase(requireEnv('DATABASE_URL'));
try {
  await migrateDatabase(db);
} finally {
  await closeDatabase(sql);
}
