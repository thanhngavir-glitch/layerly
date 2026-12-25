import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { loadEnv } from '../env.mjs';
import { ConfigError, loadConfig } from './config.js';
import { closeDatabase, createDatabase } from './db/index.js';
import { backUpDatabase, backUpSnapshots, listBackups, openBackup } from './storage/backup.js';
import { LocalStorage, openStorage, StorageError } from './storage/index.js';
import { migrate } from './storage/transfer.js';

const USAGE = `Usage:
  storage-admin migrate --to s3|local [--dry-run]  Copies all files between the data folder and S3
  storage-admin backups                            Lists the backups in S3
  storage-admin backup-snapshots <stamp>           Copies the documents the database needs
  storage-admin backup <stamp>                     Stores the database that arrives on the input
  storage-admin restore <stamp|latest> <file|->    Gets a database back, and its documents`;
const PROGRESS_MS = 5000;

const usage = (): never => {
  console.error(USAGE);
  process.exit(1);
};
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** The settings of S3 count here even before the app uses them. */
function openS3() {
  const database = process.env.DATABASE_URL || 'postgres://not-needed@localhost/none';
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: database,
    NODE_ENV: 'development',
    STORAGE_DRIVER: 's3',
    // Copies on this computer are for the app. Here they would only take space away from it.
    S3_CACHE_MB: '0',
  });
  return { config, s3: openStorage(config) };
}

async function runMigration(target: string | undefined, isDryRun: boolean): Promise<void> {
  if (target !== 's3' && target !== 'local') return usage();
  const { config, s3 } = openS3();
  const local = new LocalStorage(config.DATA_DIR);
  await s3.check();
  let shownAt = Date.now();
  const result = await migrate({
    from: target === 's3' ? local : s3,
    to: target === 's3' ? s3 : local,
    isDryRun,
    onProgress: ({ copied, bytes }, total) => {
      if (Date.now() - shownAt < PROGRESS_MS) return;
      shownAt = Date.now();
      console.log(
        `${copied} of ${total.objects} files, ${megabytes(bytes)} of ${megabytes(total.bytes)}`,
      );
    },
  });
  const { copied, bytes, skipped, damaged } = result;
  for (const key of damaged) console.error(`Not copied, because its content is damaged: ${key}`);
  console.log(
    `${isDryRun ? 'Would copy' : 'Copied'} ${copied} files (${megabytes(bytes)}). ${skipped} were there already. ${damaged.length} are damaged.`,
  );
  if (damaged.length > 0) process.exitCode = 1;
}

async function withDatabase<T>(
  address: string,
  work: (db: ReturnType<typeof createDatabase>['db']) => Promise<T>,
): Promise<T> {
  const { db, sql } = createDatabase(address);
  try {
    return await work(db);
  } finally {
    await closeDatabase(sql);
  }
}

async function saveSnapshots(stamp: string): Promise<void> {
  const { config, s3 } = openS3();
  const missing = await withDatabase(config.DATABASE_URL, (db) => backUpSnapshots(s3, db, stamp));
  for (const key of missing) console.error(`Not in the storage: ${key}`);
}

async function run(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { to: { type: 'string' }, 'dry-run': { type: 'boolean' } },
  });
  const [command, stamp, file] = positionals;
  if (command === 'migrate') return runMigration(values.to, values['dry-run'] ?? false);
  if (command === 'backups') {
    for (const each of await listBackups(openS3().s3)) console.log(each);
  } else if (command === 'backup-snapshots' && stamp) {
    await saveSnapshots(stamp);
  } else if (command === 'backup' && stamp) {
    await saveSnapshots(stamp);
    const keep = Number(process.env.KEEP || 14);
    if (!Number.isInteger(keep) || keep < 1) throw new Error('KEEP: is not a number of backups');
    const size = await backUpDatabase(openS3().s3, stamp, process.stdin, keep);
    console.error(`Stored the database in S3 (${megabytes(size)}).`);
  } else if (command === 'restore' && stamp && file) {
    const backup = await openBackup(openS3().s3, stamp);
    const target = file === '-' ? process.stdout : createWriteStream(file, { mode: 0o600 });
    await pipeline(backup.database, target);
    console.error(`Got backup ${backup.stamp}, and put ${backup.snapshots} documents back.`);
  } else usage();
}

try {
  loadEnv();
  await run();
} catch (error) {
  const isExpected = error instanceof ConfigError || error instanceof StorageError;
  console.error(error instanceof Error ? error.message : String(error));
  if (isExpected && process.argv[2] === 'migrate')
    console.error('What was copied stays. Run the same command again to go on.');
  process.exitCode = 1;
}
