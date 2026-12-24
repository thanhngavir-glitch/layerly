import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { closeDatabase, createDatabase, migrateDatabase } from './db/index.js';
const config = loadConfig();
const { db, sql } = createDatabase(config.DATABASE_URL);
const app = await buildApp({ config, db, sql });
try { await migrateDatabase(db); await app.listen({ host: config.HOST, port: config.PORT }); app.log.info({ port: config.PORT }, 'design-studio server listening'); } catch (error) { app.log.error(error); await closeDatabase(sql); process.exit(1); }
// Rooms write a snapshot and tell their people before they close.
// Browsers also hold connections without a request, and those would never end by themselves.
const REQUEST_GRACE_MS = 2000;
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    setTimeout(() => app.server.closeAllConnections(), REQUEST_GRACE_MS);
    void app.close().finally(() => process.exit(0));
  });
