import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { closeDatabase, createDatabase, migrateDatabase } from './db/index.js';
const config = loadConfig();
const { db, sql } = createDatabase(config.DATABASE_URL);
const app = await buildApp({ config, db, sql });
try { await migrateDatabase(db); await app.listen({ host: config.HOST, port: config.PORT }); app.log.info({ port: config.PORT }, 'design-studio server listening'); } catch (error) { app.log.error(error); await closeDatabase(sql); process.exit(1); }
