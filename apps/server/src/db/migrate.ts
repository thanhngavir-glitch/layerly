import { closeDatabase, createDatabase, migrateDatabase } from './index.js';
const { db, sql } = createDatabase();
try { await migrateDatabase(db); } finally { await closeDatabase(sql); }
