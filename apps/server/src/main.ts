import { loadEnv } from '../env.mjs';
import { buildApp } from './app.js';
import { ConfigError, loadConfig, type ServerConfig } from './config.js';
import { closeDatabase, createDatabase, migrateDatabase } from './db/index.js';
import { StorageError } from './storage/index.js';

/** Browsers also hold connections without a request, and those would never end by themselves. */
const REQUEST_GRACE_MS = 2000;

function readSettings(): ServerConfig {
  try {
    loadEnv();
    return loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`The settings do not work.\n${error.message}`);
    process.exit(1);
  }
}

const config = readSettings();
const { db, sql } = createDatabase(config.DATABASE_URL);
const app = await buildApp({ config, db, sql });
try {
  await app.storage.check();
  await migrateDatabase(db);
  await app.rooms.checkStorage();
  await app.listen({ host: config.HOST, port: config.PORT });
  app.log.info(
    { port: config.PORT, storage: app.storage.driver },
    'design-studio server listening',
  );
} catch (error) {
  // The reason is all that helps here. A list of functions would hide it.
  if (error instanceof StorageError) app.log.error({ event: 'storage_failed' }, error.message);
  else app.log.error(error);
  await closeDatabase(sql);
  process.exit(1);
}
// Rooms write a snapshot and tell their people before they close.
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    setTimeout(() => app.server.closeAllConnections(), REQUEST_GRACE_MS);
    void app.close().finally(() => process.exit(0));
  });
