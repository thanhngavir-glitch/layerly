import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadEnv } from '../apps/server/env.mjs';

export const root = resolve(import.meta.dirname, '..');

/** Everything a shared app keeps. It is outside of git and of folders that the system cleans up. */
export function sharePaths(env = process.env) {
  const home = resolve(env.SHARE_DIR ?? join(homedir(), '.design-studio/share'));
  return {
    home,
    settings: join(home, '.env'),
    postgres: join(home, 'postgres'),
    postgresPassword: join(home, 'postgres-password'),
    data: join(home, 'data'),
    backups: join(home, 'backups'),
    certificate: join(home, 'tls/app.crt'),
    key: join(home, 'tls/app.key'),
    certificateNames: join(home, 'tls/names'),
    code: join(home, 'signup-code'),
    pid: join(home, 'share.pid'),
    log: join(home, 'server.log'),
    postgresLog: join(home, 'postgres.log'),
  };
}

export const sharePorts = (env = process.env) => ({
  app: Number(env.SHARE_PORT ?? 4422),
  postgres: Number(env.SHARE_POSTGRES_PORT ?? 5533),
});

const SETTINGS = `# Cấu hình của bản chia sẻ trên máy này. File này chứa khóa, đừng gửi cho ai.
# Sửa xong thì chạy lại pnpm share. Mọi biến có trong .env.example ở gốc repository.

# Địa chỉ công khai khi có proxy hoặc tunnel, ví dụ https://design.example.com
PUBLIC_ORIGIN=
TRUST_PROXY=

# Đổi thành s3 sau khi đã chép dữ liệu bằng: pnpm storage:migrate --to s3 --share
STORAGE_DRIVER=local
S3_ENDPOINT=
S3_REGION=
S3_BUCKET=
S3_PREFIX=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_FORCE_PATH_STYLE=
`;

/**
 * The shared app has settings of its own. The ones in the folder of the code belong to the demo,
 * and must never decide where a team keeps its files.
 */
export function loadShareSettings({ home, settings }, env = process.env) {
  if (!existsSync(settings)) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(settings, SETTINGS, { mode: 0o600 });
  }
  chmodSync(settings, 0o600);
  env.ENV_FILE = settings;
  loadEnv(settings, env);
}

/** Sample people and signing in without a password must never be reachable from the network. */
export function refuseDemo(env = process.env) {
  if (env.DEMO_AUTO_LOGIN && !['0', 'false'].includes(env.DEMO_AUTO_LOGIN))
    throw new Error(
      'DEMO_AUTO_LOGIN is set. Anyone could get in without a password, so nothing was started.',
    );
}

/** The settings of the server. What belongs to the demo is not passed on. */
export function serverSettings({ env = process.env, paths, ports, names, database, code }) {
  const kept = { ...env };
  delete kept.DEMO_AUTO_LOGIN;
  delete kept.DEMO_PASSWORD;
  return {
    ...kept,
    NODE_ENV: 'production',
    HOST: '0.0.0.0',
    PORT: String(ports.app),
    APP_ORIGIN: names.map((name) => `https://${name}:${ports.app}`).join(','),
    SIGNUP_CODE: code,
    DATABASE_URL: database,
    DATA_DIR: paths.data,
    STATIC_DIR: join(root, 'apps/web/dist'),
    TLS_CERT_FILE: paths.certificate,
    TLS_KEY_FILE: paths.key,
  };
}

const isPrivate = (address) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);

/** Addresses in the office network. Virtual networks of other programs are left out. */
export function lanAddresses(interfaces = networkInterfaces()) {
  return Object.entries(interfaces)
    .filter(([name]) => /^(en|eth|wl)/.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter(({ family, internal, address }) => family === 'IPv4' && !internal && isPrivate(address))
    .map(({ address }) => address);
}

/** The name that other computers in the same network find this one by. */
export function localHostname() {
  const { stdout, status } = spawnSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' });
  const name = status === 0 ? stdout.trim() : hostname().replace(/\.local$/, '');
  return /^[\w-]+$/.test(name) ? `${name.toLowerCase()}.local` : undefined;
}

/** Every name the app can be opened at. The first one is used in links for other people. */
export function shareNames(addresses = lanAddresses(), local = localHostname()) {
  return [...addresses, ...(local ? [local] : []), 'localhost', '127.0.0.1'];
}

const isAddress = (name) => /^[\d.]+$/.test(name);

/** Makes a new certificate when an address changed or the old one ends within a month. */
export function ensureCertificate({ certificate, key, certificateNames }, names) {
  const wanted = names.join('\n');
  const isCurrent =
    [certificate, key, certificateNames].every((file) => existsSync(file)) &&
    readFileSync(certificateNames, 'utf8') === wanted &&
    spawnSync('openssl', ['x509', '-checkend', '2592000', '-noout', '-in', certificate]).status === 0;
  if (isCurrent) return false;
  mkdirSync(dirname(certificate), { recursive: true, mode: 0o700 });
  const list = names.map((name) => `${isAddress(name) ? 'IP' : 'DNS'}:${name}`).join(',');
  const made = spawnSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365'],
      ...['-keyout', key, '-out', certificate, '-subj', '/CN=Design Studio'],
      ...['-addext', `subjectAltName=${list}`, '-addext', 'extendedKeyUsage=serverAuth'],
    ],
    { encoding: 'utf8' },
  );
  if (made.status !== 0) throw new Error(`The certificate could not be made. ${made.stderr}`);
  chmodSync(key, 0o600);
  writeFileSync(certificateNames, wanted);
  return true;
}

/** No letters and digits that look alike, because people read it to each other. */
const CODE_SIGNS = 'abcdefghjkmnpqrstuvwxyz23456789';

export function newCode() {
  const part = () =>
    Array.from({ length: 4 }, () => CODE_SIGNS[randomInt(CODE_SIGNS.length)]).join('');
  return [part(), part(), part()].join('-');
}

/** Reads a secret, or makes one that stays the same from now on. */
export function keptSecret(file, make) {
  if (!existsSync(file)) writeFileSync(file, make(), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}

/** Where the demo keeps its things. Tests give it an empty folder and ports of their own. */
export function demoPaths(env = process.env) {
  const own = env.DEMO_DIR && resolve(env.DEMO_DIR);
  const app = Number(env.DEMO_PORT ?? 4322);
  return {
    postgres: own ? join(own, 'postgres') : '/tmp/design-studio-pg',
    postgresLog: own ? join(own, 'postgres.log') : '/tmp/design-studio-pg.log',
    data: join(own ?? root, 'data'),
    pid: join(own ?? root, '.demo-server.pid'),
    certificate: join(root, '.dev-certs/localhost.crt'),
    key: join(root, '.dev-certs/localhost.key'),
    ports: { app, secure: app + 1, postgres: Number(env.DEMO_POSTGRES_PORT ?? 5433) },
  };
}

export const isTaken = (port) =>
  new Promise((done) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => done(false));
  });

/** The process that shares the app at the moment. */
export const runningShare = ({ pid }) => runningScript(pid, 'scripts/share.mjs');

export function runningScript(file, script) {
  if (!existsSync(file)) return undefined;
  const id = Number(readFileSync(file, 'utf8'));
  if (!Number.isInteger(id) || id <= 0) return undefined;
  // The number may belong to another program after a restart of the computer.
  const { stdout } = spawnSync('ps', ['-p', String(id), '-o', 'command='], { encoding: 'utf8' });
  return stdout.includes(script) ? id : undefined;
}

/** Where PostgreSQL 17 usually is: from Homebrew on a Mac or Linux, and from packages on Linux. */
const POSTGRES_PLACES = [
  '/opt/homebrew/opt/postgresql@17/bin',
  '/usr/local/opt/postgresql@17/bin',
  '/usr/lib/postgresql/17/bin',
  '/home/linuxbrew/.linuxbrew/opt/postgresql@17/bin',
];

export function postgresTools(env = process.env) {
  if (env.PG_BIN) return env.PG_BIN;
  const { stdout } = spawnSync('brew', ['--prefix', 'postgresql@17'], { encoding: 'utf8' });
  const places = [...(stdout?.trim() ? [`${stdout.trim()}/bin`] : []), ...POSTGRES_PLACES];
  const found = places.find((place) => existsSync(join(place, 'initdb')));
  if (found) return found;
  throw new Error(
    'PostgreSQL 17 is missing. Install it with: brew install postgresql@17. If it is somewhere else, set PG_BIN.',
  );
}

export function databaseUrl(paths, ports) {
  const password = readFileSync(paths.postgresPassword, 'utf8').trim();
  return `postgres://design_studio:${password}@127.0.0.1:${ports.postgres}/design_studio`;
}

/** Stops the database if it is running. Its data stays. */
export function stopPostgres(paths, tools) {
  if (existsSync(join(paths.postgres, 'postmaster.pid')))
    spawnSync(join(tools, 'pg_ctl'), ['-D', paths.postgres, '-m', 'fast', '-w', 'stop']);
}

/** Saves the database and the stored files, or in S3 the database only. Returns the folder. */
export function backUp(paths, ports, tools) {
  const { status, stdout, stderr } = spawnSync(join(root, 'infra/backup.sh'), [], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${tools}:${process.env.PATH}`,
      DATABASE_URL: databaseUrl(paths, ports),
      DATA_DIR: paths.data,
      BACKUP_DIR: paths.backups,
      KEEP: process.env.BACKUPS_KEEP || '3',
    },
  });
  if (status !== 0) throw new Error(`The backup did not work. ${stderr}`);
  return stdout.trim().replace(/^backup=/, '');
}
