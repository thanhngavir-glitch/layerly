import { loadConfig } from './config.js';
import { closeDatabase, createDatabase, migrateDatabase } from './db/index.js';
import { PROCESSING_TIMEOUT_MS, PsdLibrary } from './modules/psd-library/index.js';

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

const config = loadConfig({ ...process.env, NODE_ENV: 'development' });
const { db, sql } = createDatabase(config.DATABASE_URL);
try {
  await migrateDatabase(db);
  const library = new PsdLibrary({
    db,
    dataDir: config.DATA_DIR,
    limits: { memory: config.PSD_MEMORY_MB * 1024 * 1024, timeoutMs: PROCESSING_TIMEOUT_MS },
    log: { error: (entry: unknown) => console.error(entry) },
  });
  if (isPurge) {
    const { entries, originals } = await library.purge(new Date(Date.now() - days * 86_400_000));
    console.log(
      `Removed ${entries} deleted files and ${originals} originals nobody uses any more.`,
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
