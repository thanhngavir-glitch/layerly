import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  chmodSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  backUp,
  databaseUrl,
  ensureCertificate,
  isTaken,
  keptSecret,
  loadShareSettings,
  newCode,
  postgresTools,
  refuseDemo,
  root,
  runningShare,
  serverSettings,
  shareNames,
  sharePaths,
  sharePorts,
  stopPostgres,
} from './share-lib.mjs';

/** Runs the app for a team in the same network until it is stopped. */
const NETWORK_CHECK_MS = 20_000;
const paths = sharePaths();
const ports = sharePorts();
let tools;
let server;
let names = [];
let isStopping = false;
let isRestarting = false;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function run(command, args, options = {}) {
  const { status, stderr } = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  if (status !== 0) throw new Error(`${command.split('/').at(-1)} did not work. ${stderr ?? ''}`);
}

/** It listens on this computer only, and even here it asks for the password. */
function startPostgres() {
  const password = keptSecret(paths.postgresPassword, () => randomBytes(24).toString('hex'));
  if (!existsSync(join(paths.postgres, 'PG_VERSION')))
    run(join(tools, 'initdb'), [
      ...['-D', paths.postgres, '-U', 'design_studio', '--auth=scram-sha-256'],
      ...[`--pwfile=${paths.postgresPassword}`, '--encoding=UTF8', '--locale=C'],
    ]);
  const options = `-p ${ports.postgres} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`;
  const start = ['-D', paths.postgres, '-l', paths.postgresLog, '-o', options, '-w', 'start'];
  // With an output of ours the database would keep it open, and this would never end.
  run(join(tools, 'pg_ctl'), start, { stdio: 'ignore' });
  const target = ['-h', '127.0.0.1', '-p', String(ports.postgres), '-U', 'design_studio'];
  const query = (database, sql) =>
    spawnSync(join(tools, 'psql'), [...target, '-d', database, '-Atc', sql], {
      encoding: 'utf8',
      env: { ...process.env, PGPASSWORD: password },
    }).stdout?.trim();
  if (query('postgres', "SELECT 1 FROM pg_database WHERE datname = 'design_studio'") !== '1')
    query('postgres', 'CREATE DATABASE design_studio');
  return query;
}

/** An update of the app may change the database, so what is there is saved first. */
function backUpBeforeUpdate(query) {
  const known = Number(
    query('design_studio', 'SELECT count(*) FROM drizzle.__drizzle_migrations') || 0,
  );
  const journal = join(root, 'apps/server/src/db/migrations/meta/_journal.json');
  if (known === 0 || known >= JSON.parse(readFileSync(journal, 'utf8')).entries.length) return;
  console.log(`The database is about to be updated. Backup: ${backUp(paths, ports, tools)}`);
}

async function startServer() {
  names = shareNames();
  if (ensureCertificate(paths, names)) console.log('Made a certificate for the current addresses.');
  const code = keptSecret(paths.code, newCode);
  const database = databaseUrl(paths, ports);
  if (existsSync(paths.log)) renameSync(paths.log, `${paths.log}.1`);
  const log = openSync(paths.log, 'w', 0o600);
  // The compiled code, like in the container.
  const child = spawn(process.execPath, ['apps/server/dist/main.js'], {
    cwd: root,
    env: serverSettings({ paths, ports, names, database, code }),
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  server = child;
  child.once('exit', () => {
    if (isStopping || isRestarting) return;
    console.error(`The app ended by itself. Look into ${paths.log}`);
    void stop(1);
  });
  const healthz = `https://127.0.0.1:${ports.app}/healthz`;
  const isReady = () => spawnSync('curl', ['-skf', '-m', '2', healthz]).status === 0;
  for (let count = 0; !isReady(); count += 1) {
    if (isStopping) return;
    if (child.exitCode !== null || count > 150)
      throw new Error(`The app did not start. Look into ${paths.log}`);
    await pause(200);
  }
  announce(code);
}

function announce(code) {
  const own = names
    .filter((name) => !['localhost', '127.0.0.1'].includes(name))
    .map((name) => `https://${name}:${ports.app}`);
  const outside = process.env.PUBLIC_ORIGIN?.split(',')[0]?.trim().replace(/\/$/, '');
  const link = outside || own[0] || `https://localhost:${ports.app}`;
  const team = [...(outside ? [outside] : []), ...own].map((url) => `  For your team:     ${url}`);
  console.log(
    [
      '',
      'Design Studio is shared',
      ...(team.length > 0 ? team : ['  No network was found, so only this computer can open it.']),
      // Not localhost: the demo is there, and browsers share cookies between ports.
      `  On this computer:  https://127.0.0.1:${ports.app}`,
      `  Invite link:       ${link}/signup?code=${code}`,
      `  Invite code:       ${code}`,
      '',
      'Open it yourself first and sign up: the first account is the admin.',
      'Browsers warn about the certificate once, because this computer made it.',
      `Everything is kept in ${paths.home}`,
      ...(process.env.STORAGE_DRIVER === 's3' ? ['Pictures, PSD files and documents are in S3.'] : []),
      'Stop: Ctrl+C or pnpm share:stop. New code: pnpm share:code. Backup: pnpm share:backup.',
      '',
    ].join('\n'),
  );
}

async function endServer() {
  const child = server;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const force = setTimeout(() => child.kill('SIGKILL'), 10_000);
    child.once('exit', () => {
      clearTimeout(force);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function restart(reason) {
  if (isStopping || isRestarting) return;
  isRestarting = true;
  try {
    console.log(reason);
    await endServer();
    await startServer();
    isRestarting = false;
  } catch (error) {
    console.error(error.message);
    await stop(1);
  }
}

async function stop(status = 0) {
  if (isStopping) return;
  isStopping = true;
  await endServer();
  stopPostgres(paths, tools);
  unlinkSync(paths.pid);
  console.log('Stopped. Everything is kept for the next time.');
  process.exit(status);
}

try {
  loadShareSettings(paths);
  refuseDemo();
  if (runningShare(paths)) throw new Error('It is shared already. Stop it with: pnpm share:stop');
  tools = postgresTools();
  // The database is left over when the terminal was closed the hard way.
  stopPostgres(paths, tools);
  for (const [name, port] of Object.entries(ports))
    if (await isTaken(port)) throw new Error(`Port ${port} (${name}) is used by another program.`);
  mkdirSync(paths.data, { recursive: true });
  chmodSync(paths.home, 0o700);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
writeFileSync(paths.pid, String(process.pid));
// The last one arrives when the terminal is closed. Nobody can read the output after that.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void stop());
for (const output of [process.stdout, process.stderr]) output.on('error', () => undefined);
process.on('SIGUSR2', () => void restart('Starting again with the new invite code.'));
try {
  console.log('Preparing the app…');
  run('pnpm', ['build'], { stdio: ['ignore', 'ignore', 'pipe'] });
  backUpBeforeUpdate(startPostgres());
  await startServer();
  setInterval(() => {
    if (shareNames().join() !== names.join())
      void restart('The address of this computer changed.');
  }, NETWORK_CHECK_MS);
} catch (error) {
  console.error(error.message);
  await stop(1);
}
