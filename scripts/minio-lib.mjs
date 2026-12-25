import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { keepInEnv } from '../apps/server/env.mjs';
import { isTaken, root, runningScript } from './share-lib.mjs';

/** A storage like S3 on this computer, to develop and test with. Nobody else can reach it. */
export function minioPaths(env = process.env) {
  const home = resolve(env.MINIO_DIR || join(root, '.minio'));
  return {
    home,
    data: join(home, 'data'),
    pid: join(home, 'minio.pid'),
    log: join(home, 'minio.log'),
    port: Number(env.MINIO_PORT || 9100),
    consolePort: Number(env.MINIO_CONSOLE_PORT || 9101),
  };
}

export const runningMinio = ({ pid }) => runningScript(pid, 'minio server');
const addressOf = ({ port }) => `http://127.0.0.1:${port}`;
/** The settings can also name the storage of a company, which is none of our business then. */
export const isForMinio = (paths, { S3_ENDPOINT, S3_BUCKET } = process.env) =>
  S3_ENDPOINT ? S3_ENDPOINT === addressOf(paths) : !S3_BUCKET;

/** Makes keys for this computer only, and tells the app to use them unless it has others. */
function prepareSettings(paths) {
  keepInEnv({
    MINIO_ROOT_USER: () => randomBytes(10).toString('hex'),
    MINIO_ROOT_PASSWORD: () => randomBytes(24).toString('hex'),
  });
  const { MINIO_ROOT_USER, MINIO_ROOT_PASSWORD } = process.env;
  const isConfigured = process.env.S3_BUCKET || process.env.S3_ENDPOINT;
  if (!isConfigured)
    keepInEnv({
      S3_ENDPOINT: () => addressOf(paths),
      S3_BUCKET: () => 'design-studio-dev',
      S3_ACCESS_KEY_ID: () => MINIO_ROOT_USER,
      S3_SECRET_ACCESS_KEY: () => MINIO_ROOT_PASSWORD,
      S3_FORCE_PATH_STYLE: () => 'true',
    });
  return process.env.S3_ENDPOINT === addressOf(paths) ? process.env.S3_BUCKET : undefined;
}

const isHealthy = (paths) =>
  fetch(`${addressOf(paths)}/minio/health/live`).then(
    ({ ok }) => ok,
    () => false,
  );

async function createBucket(paths, Bucket) {
  const { S3Client, CreateBucketCommand } = createRequire(
    join(root, 'apps/server/package.json'),
  )('@aws-sdk/client-s3');
  const { MINIO_ROOT_USER: accessKeyId, MINIO_ROOT_PASSWORD: secretAccessKey } = process.env;
  const client = new S3Client({
    endpoint: addressOf(paths),
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  try {
    await client.send(new CreateBucketCommand({ Bucket }));
  } catch (error) {
    if (['InvalidAccessKeyId', 'SignatureDoesNotMatch'].includes(error.name))
      throw new Error('MinIO runs with other keys than .env has. Stop it with: pnpm minio:stop');
    if (error.name !== 'BucketAlreadyOwnedByYou') throw new Error(`No bucket: ${error.name}`);
  } finally {
    client.destroy();
  }
}

/** Starts it in the background, or uses the one that runs already. Returns the bucket. */
export async function startMinio(paths) {
  const bucket = prepareSettings(paths);
  if (!runningMinio(paths)) {
    if (spawnSync('minio', ['--version']).status !== 0)
      throw new Error('MinIO is missing. Install it with: brew install minio');
    for (const port of [paths.port, paths.consolePort])
      if (await isTaken(port)) throw new Error(`Port ${port} is used by another program.`);
    mkdirSync(paths.data, { recursive: true, mode: 0o700 });
    const { PATH, HOME, MINIO_ROOT_USER, MINIO_ROOT_PASSWORD } = process.env;
    const log = openSync(paths.log, 'w', 0o600);
    const addresses = [
      ...['--address', `127.0.0.1:${paths.port}`],
      ...['--console-address', `127.0.0.1:${paths.consolePort}`],
    ];
    const child = spawn('minio', ['server', paths.data, ...addresses], {
      env: { PATH, HOME, MINIO_ROOT_USER, MINIO_ROOT_PASSWORD, MINIO_UPDATE: 'off' },
      stdio: ['ignore', log, log],
      detached: true,
    });
    closeSync(log);
    writeFileSync(paths.pid, String(child.pid));
    child.unref();
  }
  for (let count = 0; !(await isHealthy(paths)); count += 1) {
    if (count > 100) throw new Error(`MinIO did not start. Look into ${paths.log}`);
    await new Promise((done) => setTimeout(done, 100));
  }
  if (bucket) await createBucket(paths, bucket);
  return bucket;
}

/** Its data stays. */
export async function stopMinio(paths) {
  const id = runningMinio(paths);
  if (!id) return false;
  process.kill(id, 'SIGTERM');
  for (let count = 0; count < 100 && runningMinio(paths); count += 1)
    await new Promise((done) => setTimeout(done, 100));
  rmSync(paths.pid, { force: true });
  return true;
}
