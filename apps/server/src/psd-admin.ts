import { loadEnv } from '../env.mjs';
import { loadConfig } from './config.js';
import { closeDatabase, createDatabase, migrateDatabase } from './db/index.js';
import { effectFiles, PsdEffects } from './modules/psd-effects/index.js';
import { PROCESSING_TIMEOUT_MS, PsdLibrary, psdVersionSettings } from './modules/psd-library/index.js';
import { openStorage } from './storage/index.js';

const USAGE = `Usage:
  psd-admin rebuild        Makes all previews and layer pictures again from the original files
  psd-admin purge <days>   Removes files for good that were deleted at least this many days ago`;

const [command, argument] = process.argv.slice(2);
const days = Number(argument);
const isPurge = command === 'purge' && argument !== undefined && days >= 0;
if (command !== 'rebuild' && !isPurge) {
  console.error(USAGE);
  process.exit(1);
}

loadEnv();
const config = loadConfig({ ...process.env, NODE_ENV: 'development' });
const { db, sql } = createDatabase(config.DATABASE_URL);
try {
  const storage = openStorage(config);
  await storage.check();
  await migrateDatabase(db);
  const library = new PsdLibrary({
    db,
    storage,
    dataDir: config.DATA_DIR,
    limits: { memory: config.PSD_MEMORY_MB * 1024 * 1024, timeoutMs: PROCESSING_TIMEOUT_MS },
    ...psdVersionSettings(config),
    log: { error: (entry: unknown) => console.error(entry) },
  });
  if (isPurge) {
    const { entries, originals } = await library.purge(new Date(Date.now() - days * 86_400_000));
    const files = effectFiles(storage, config.DATA_DIR);
    const effects = await new PsdEffects({ db, storage, files }).cleanUp();
    console.log(
      `Removed ${entries} deleted files and ${originals} originals and ${effects} files of effects that nobody uses any more.`,
    );
  } else {
    const { ready, lost } = await library.rebuild();
    for (const { id, error } of lost) console.error(`${id}: ${error}`);
    console.log(`${ready} files are ready, ${lost.length} could not be made again.`);
    if (lost.length > 0) process.exitCode = 1;
  }
} finally {
  await closeDatabase(sql);
}
