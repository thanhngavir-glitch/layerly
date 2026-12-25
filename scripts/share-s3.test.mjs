import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { loadEnv } from '../apps/server/env.mjs';
import { minioPaths, runningMinio } from './minio-lib.mjs';
import { loadShareSettings, postgresTools, root, sharePaths } from './share-lib.mjs';

const home = () => mkdtempSync(join(tmpdir(), 'design-studio-share-'));

test('has settings of its own that only the owner may read', () => {
  const paths = sharePaths({ SHARE_DIR: join(home(), 'new') });
  const env = {};
  loadShareSettings(paths, env);
  assert.equal(statSync(paths.settings).mode & 0o777, 0o600);
  assert.equal(statSync(paths.home).mode & 0o777, 0o700);
  assert.equal(env.STORAGE_DRIVER, 'local');
  // The server reads this file too, and not the one that belongs to the demo.
  assert.equal(env.ENV_FILE, paths.settings);

  writeFileSync(paths.settings, 'STORAGE_DRIVER=s3\nS3_BUCKET=team\nPUBLIC_ORIGIN=\n', { mode: 0o644 });
  const real = { PUBLIC_ORIGIN: 'https://design.example.com' };
  loadShareSettings(paths, real);
  assert.equal(statSync(paths.settings).mode & 0o777, 0o600);
  assert.deepEqual(
    [real.STORAGE_DRIVER, real.S3_BUCKET, real.PUBLIC_ORIGIN],
    ['s3', 'team', 'https://design.example.com'],
  );
});

test('uses the PostgreSQL that is asked for', () => {
  assert.equal(postgresTools({ PG_BIN: '/somewhere/bin' }), '/somewhere/bin');
});

loadEnv();
const minio = minioPaths();
const { MINIO_ROOT_USER, MINIO_ROOT_PASSWORD } = process.env;
const isAvailable =
  MINIO_ROOT_USER &&
  (runningMinio(minio) ||
    (await fetch(`http://127.0.0.1:${minio.port}/minio/health/live`).then(
      ({ ok }) => ok,
      () => false,
    )));
if (!isAvailable && process.env.TEST_REQUIRES_MINIO) throw new Error('MinIO is not running');

test(
  'shares the app with its files in S3, and shows no key anywhere',
  { skip: isAvailable ? false : 'MinIO is not running. Start it with: pnpm minio', timeout: 180_000 },
  async () => {
    const paths = sharePaths({ SHARE_DIR: home() });
    const bucket = `share-${randomBytes(6).toString('hex')}`;
    const { S3Client, CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, ListObjectsV2Command } =
      createRequire(join(root, 'apps/server/package.json'))('@aws-sdk/client-s3');
    const endpoint = `http://127.0.0.1:${minio.port}`;
    const credentials = { accessKeyId: MINIO_ROOT_USER, secretAccessKey: MINIO_ROOT_PASSWORD };
    const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials });
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    const keys = async () => {
      const { Contents = [] } = await client.send(new ListObjectsV2Command({ Bucket: bucket }));
      return Contents.map(({ Key }) => Key);
    };

    // Nothing from the environment of this test may help, only the file.
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LC_ALL: 'C',
      SHARE_DIR: paths.home,
      SHARE_PORT: '4461',
      SHARE_POSTGRES_PORT: '5561',
      ...(process.env.PG_BIN ? { PG_BIN: process.env.PG_BIN } : {}),
    };
    loadShareSettings(paths, {});
    const settings = readFileSync(paths.settings, 'utf8')
      .replace(/^(STORAGE_DRIVER|S3_\w+)=.*\n/gm, '');
    writeFileSync(paths.settings, settings);
    appendFileSync(
      paths.settings,
      [
        'STORAGE_DRIVER=s3',
        `S3_ENDPOINT=${endpoint}`,
        `S3_BUCKET=${bucket}`,
        `S3_ACCESS_KEY_ID=${MINIO_ROOT_USER}`,
        `S3_SECRET_ACCESS_KEY=${MINIO_ROOT_PASSWORD}`,
        'S3_FORCE_PATH_STYLE=true\n',
      ].join('\n'),
    );
    const run = (script) =>
      spawnSync(process.execPath, [`scripts/${script}.mjs`], { cwd: root, env, encoding: 'utf8' });
    let output = '';
    const share = spawn(process.execPath, ['scripts/share.mjs'], { cwd: root, env });
    for (const stream of [share.stdout, share.stderr])
      stream.on('data', (data) => (output += String(data)));
    const ended = new Promise((done) => share.once('exit', done));
    after(async () => {
      share.kill('SIGTERM');
      await ended;
      for (const Key of await keys())
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
      await client.send(new DeleteBucketCommand({ Bucket: bucket }));
      client.destroy();
      rmSync(paths.home, { recursive: true, force: true });
    });
    for (let count = 0; !output.includes('Stop: Ctrl+C'); count += 1) {
      assert.ok(count < 1200 && share.exitCode === null, `It did not start: ${output}`);
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.match(output, /are in S3/);

    const address = 'https://127.0.0.1:4461';
    const jar = join(paths.home, 'cookies');
    const curl = (...args) =>
      spawnSync('curl', ['-sk', '-b', jar, '-c', jar, '-H', `origin: ${address}`, ...args], {
        encoding: 'utf8',
      }).stdout;
    const code = readFileSync(paths.code, 'utf8');
    const person = { email: 'ann@example.com', name: 'Ann', password: 'password-1', code };
    const json = ['-H', 'content-type: application/json', '-d'];
    curl(...json, JSON.stringify(person), `${address}/api/auth/signup`);
    const picture = join(paths.home, 'picture.png');
    writeFileSync(picture, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(500)]));
    const binary = ['-H', 'content-type: application/octet-stream', '--data-binary'];
    const { hash } = JSON.parse(curl(...binary, `@${picture}`, `${address}/api/blobs`));
    assert.ok((await keys()).includes(`blobs/${hash}`));
    assert.ok(!existsSync(join(paths.data, 'blobs')));
    const config = curl(`${address}/api/config`);
    assert.equal(JSON.parse(config).needsSignupCode, true);

    const backup = run('share-backup');
    const stamp = backup.stdout.trim().split('/').at(-1);
    assert.equal(backup.status, 0, backup.stderr);
    assert.deepEqual(readdirSync(join(paths.backups, stamp)), ['database.dump']);
    assert.ok((await keys()).includes(`backups/${stamp}/database.dump`));

    const processes = spawnSync('ps', ['-Ao', 'command='], { encoding: 'utf8' }).stdout;
    const everything = [output, config, backup.stdout, backup.stderr, readFileSync(paths.log, 'utf8')];
    const password = readFileSync(paths.postgresPassword, 'utf8').trim();
    for (const secret of [MINIO_ROOT_USER, MINIO_ROOT_PASSWORD, password])
      assert.ok(![...everything, processes].some((text) => text.includes(secret)));
    assert.match(run('share-stop').stdout, /Stopped/);
    await ended;
  },
);
