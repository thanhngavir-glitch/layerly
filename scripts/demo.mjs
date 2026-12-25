import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer } from 'node:tls';
import { envFile, keepInEnv } from '../apps/server/env.mjs';
import { isForMinio, minioPaths, runningMinio, startMinio, stopMinio } from './minio-lib.mjs';
import { demoPaths, isTaken, postgresTools, root } from './share-lib.mjs';

/** Runs the app with sample people on this computer only. */
const paths = demoPaths();
const { ports } = paths;
const address = `http://localhost:${ports.app}`;
/** What the server makes of the sample people, in their order. */
const ROLES = ['Admin', 'Boss', 'Lead', 'Dev', 'Art'];
const secureAddress = `https://localhost:${ports.secure}`;
let database = '';
let tools;
let server;
let isPostgresOurs = false;
let isMinioOurs = false;
let isStopping = false;

function run(command, args, options = {}) {
  const { status } = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (status !== 0) throw new Error(`${command.split('/').at(-1)} did not work.`);
}

const works = (command, args) =>
  spawnSync(command, args, { cwd: root, stdio: 'ignore' }).status === 0;

/** Made once for this computer. Other commands and the tests find the database with it as well. */
function prepareSettings() {
  keepInEnv({ POSTGRES_PASSWORD: () => randomBytes(24).toString('hex') });
  const password = encodeURIComponent(process.env.POSTGRES_PASSWORD);
  database = `postgres://design_studio:${password}@127.0.0.1:${ports.postgres}/design_studio`;
  if (!process.env.DEMO_DIR) keepInEnv({ DATABASE_URL: () => database });
}

function makeCluster() {
  mkdirSync(paths.postgres, { recursive: true });
  const file = `${paths.postgres}.password`;
  writeFileSync(file, process.env.POSTGRES_PASSWORD, { mode: 0o600 });
  try {
    run(join(tools, 'initdb'), [
      ...['-D', paths.postgres, '-U', 'design_studio', '--auth=scram-sha-256'],
      ...[`--pwfile=${file}`, '--encoding=UTF8', '--locale=C'],
    ]);
  } finally {
    rmSync(file);
  }
}

function startPostgres() {
  const target = ['-h', '127.0.0.1', '-p', String(ports.postgres)];
  if (!existsSync(join(paths.postgres, 'PG_VERSION'))) makeCluster();
  if (works(join(tools, 'pg_isready'), target))
    console.log(`PostgreSQL ${ports.postgres} already running, reusing it.`);
  else {
    // Set before it starts, because a start that fails late can leave it running.
    isPostgresOurs = true;
    const options = `-p ${ports.postgres} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`;
    const start = ['-D', paths.postgres, '-l', paths.postgresLog, '-o', options, '-w', 'start'];
    run(join(tools, 'pg_ctl'), start, { stdio: 'ignore' });
  }
  const env = { ...process.env, PGPASSWORD: process.env.POSTGRES_PASSWORD };
  const query = (sql) =>
    spawnSync(join(tools, 'psql'), [...target, '-U', 'design_studio', '-w', '-d', 'postgres', '-Atc', sql], {
      encoding: 'utf8',
      env,
    });
  const answer = query('SELECT 1');
  if (answer.stderr.includes('password authentication failed'))
    throw new Error(
      `POSTGRES_PASSWORD in ${envFile()} is not the one the database in ${paths.postgres} was made with. Put the old one back, or delete that folder to begin again.`,
    );
  // Databases of earlier versions belong to the person who uses this computer.
  if (answer.status !== 0)
    run(join(tools, 'createuser'), [...target, '-U', userInfo().username, '--createdb', 'design_studio']);
  if (query("SELECT 1 FROM pg_database WHERE datname = 'design_studio'").stdout.trim() !== '1')
    run(join(tools, 'createdb'), [...target, '-U', 'design_studio', '-w', 'design_studio'], { env });
}

/** Files go to MinIO, the way they go to S3 where the app is deployed. */
async function startStorage() {
  const minio = minioPaths();
  if (!process.env.STORAGE_DRIVER && !isForMinio(minio))
    throw new Error(
      `The S3 settings in ${envFile()} are not for MinIO on this computer. Set STORAGE_DRIVER=s3 if the demo may put its files there, or STORAGE_DRIVER=local to keep them on the disk.`,
    );
  process.env.STORAGE_DRIVER ||= 's3';
  if (process.env.STORAGE_DRIVER !== 's3') return;
  if (isForMinio(minio)) {
    // Demos that share MinIO must not delete files that another one still needs.
    if (process.env.DEMO_DIR)
      process.env.S3_PREFIX ||= `demo-${createHash('sha256').update(paths.data).digest('hex').slice(0, 12)}`;
    isMinioOurs = !runningMinio(minio);
    await startMinio(minio);
  }
  // Demos of earlier versions kept their files here. What was copied before is left out.
  if (existsSync(join(paths.data, 'snapshots')))
    run('pnpm', ['exec', 'tsx', 'apps/server/src/storage-admin.ts', 'migrate', '--to', 's3'], {
      env: { ...process.env, DATABASE_URL: database, DATA_DIR: paths.data },
    });
}

function ensureCertificate() {
  const { certificate, key } = paths;
  if (existsSync(certificate) && existsSync(key)) return;
  mkdirSync(dirname(certificate), { recursive: true });
  run(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365'],
      ...['-keyout', key, '-out', certificate, '-subj', '/CN=localhost'],
      ...['-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'],
    ],
    { stdio: 'ignore' },
  );
}

/** Safari does not keep the session cookie without HTTPS, not even on this computer. */
function openSecureDoor() {
  const files = { cert: readFileSync(paths.certificate), key: readFileSync(paths.key) };
  const door = createServer(files, (visitor) => {
    const app = connect(ports.app, '127.0.0.1');
    visitor.pipe(app).pipe(visitor);
    visitor.on('error', () => app.destroy()).on('close', () => app.destroy());
    app.on('error', () => visitor.destroy()).on('close', () => visitor.destroy());
  });
  return new Promise((resolve, reject) => {
    door.once('error', reject).listen(ports.secure, '127.0.0.1', resolve);
  });
}

async function startServer(password) {
  server = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/main.ts'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DEMO_AUTO_LOGIN: '1',
      DEMO_PASSWORD: password,
      ALLOWED_EMAIL_DOMAINS: '',
      APP_ORIGIN: `${address},${secureAddress}`,
      PORT: String(ports.app),
      HOST: '127.0.0.1',
      DATABASE_URL: database,
      DATA_DIR: paths.data,
      STATIC_DIR: join(root, 'apps/web/dist'),
      TLS_CERT_FILE: '',
      TLS_KEY_FILE: '',
      FEATURE_FLAGS: 'editor',
    },
    stdio: 'inherit',
  });
  server.once('exit', () => {
    if (!isStopping) void stop('The app ended by itself.');
  });
  for (let count = 0; !works('curl', ['-sf', '-m', '2', `${address}/healthz`]); count += 1) {
    if (count > 100) throw new Error(`The app did not become ready on ${address}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (isStopping) return;
  }
}

/** Ends everything this script started, and nothing else. */
async function stop(problem) {
  if (isStopping) return;
  isStopping = true;
  if (problem) console.error(problem);
  if (server && server.exitCode === null && server.signalCode === null)
    await new Promise((resolve) => {
      const force = setTimeout(() => server.kill('SIGKILL'), 10_000);
      server.once('exit', () => {
        clearTimeout(force);
        resolve();
      });
      server.kill('SIGTERM');
    });
  if (isPostgresOurs)
    spawnSync(join(tools, 'pg_ctl'), ['-D', paths.postgres, '-m', 'fast', '-w', 'stop']);
  if (isMinioOurs) await stopMinio(minioPaths());
  if (existsSync(paths.pid)) unlinkSync(paths.pid);
  process.exit(problem ? 1 : 0);
}

try {
  prepareSettings();
  tools = postgresTools();
  for (const port of [ports.app, ports.secure])
    if (await isTaken(port))
      throw new Error(`Port ${port} is used by another program. Is the demo running already?`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void stop());
for (const output of [process.stdout, process.stderr]) output.on('error', () => undefined);
mkdirSync(dirname(paths.pid), { recursive: true });
writeFileSync(paths.pid, String(process.pid));
try {
  startPostgres();
  await startStorage();
  ensureCertificate();
  run('pnpm', ['exec', 'tsx', 'apps/server/src/db/migrate.ts'], {
    env: { ...process.env, DATABASE_URL: database },
  });
  run('pnpm', ['build']);
  // A new one for every start, so what is printed is always right and none is kept in git.
  const password = randomBytes(6).toString('hex');
  await startServer(password);
  await openSecureDoor();
  console.log(
    [
      'Layerly demo is ready',
      'Everybody has another role. Open each person in a browser window of their own:',
      ...ROLES.map((role, index) => `Person ${index + 1}, ${`${role}:`.padEnd(7)}${address}/?as=${index + 1}`),
      `Safari:          ${secureAddress}/`,
      `Login form: demo1@example.com to demo${ROLES.length}@example.com with password ${password}`,
      'Demo auto-login is enabled. Press Ctrl+C to stop.',
    ].join('\n'),
  );
} catch (error) {
  await stop(error.message);
}
