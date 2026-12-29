import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { files, passwordResetTokens, users } from '../db/schema.js';
import { emptyTables, openTestDatabase, SERVER_URL } from './test-database.js';

let db: Database;
let sql: SqlClient;
let databaseUrl: string;
let app: DesignStudioApp | undefined;
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-accounts-'));

async function stop(): Promise<void> {
  await app?.close();
  app = undefined;
}
async function start(settings: Record<string, string> = {}): Promise<void> {
  await stop();
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: SERVER_URL,
    DATA_DIR: dataDir,
    ...settings,
  });
  app = await buildApp({ config, db });
}
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Reply = { status: number; body: any; cookie: string };
async function call(method: Method, url: string, payload?: object, cookie?: string): Promise<Reply> {
  const response = await app!.inject({
    method,
    url,
    ...(payload ? { payload } : {}),
    headers: cookie ? { cookie } : {},
  });
  const set = response.headers['set-cookie'];
  const header = Array.isArray(set) ? set[0] : set;
  return {
    status: response.statusCode,
    body: response.body ? response.json() : undefined,
    cookie: header?.split(';')[0] ?? '',
  };
}
// The email as the name, because no two sign-ups may have one name.
const signup = (email: string, password = 'password-1', name = email) =>
  call('POST', '/api/auth/signup', { email, password, name });
const login = (email: string, password = 'password-1') =>
  call('POST', '/api/auth/login', { email, password });

beforeAll(async () => {
  ({ db, sql, url: databaseUrl } = await openTestDatabase('design_studio_accounts_test'));
});
beforeEach(async () => {
  await stop();
  await emptyTables(sql, 'users');
  await start();
});
afterAll(async () => {
  await stop();
  await closeDatabase(sql);
});

describe('sign up, log out and log in', () => {
  it('signs up into a session, logs out, then logs in again', async () => {
    const created = await signup('Person@Example.com');
    expect(created.status).toBe(200);
    expect(created.body.user).toMatchObject({ email: 'person@example.com', isAdmin: true });
    expect((await call('GET', '/api/files', undefined, created.cookie)).status).toBe(200);
    await call('POST', '/api/auth/logout', undefined, created.cookie);
    expect((await call('GET', '/api/files', undefined, created.cookie)).status).toBe(401);
    const again = await login('person@example.com');
    expect(again.status).toBe(200);
    expect(again.body.user.isAdmin).toBe(true);
  });
  it('explains a taken email, a short password and a malformed email', async () => {
    await signup('taken@example.com');
    expect((await signup('  TAKEN@example.com ')).status).toBe(409);
    expect(await signup('short@example.com', '1234567')).toMatchObject({
      status: 400,
      body: { error: 'password-too-short' },
    });
    expect(await signup('not-an-email')).toMatchObject({
      status: 400,
      body: { error: 'invalid-email' },
    });
  });
  it('refuses sign ups when they are switched off, but still lets people log in', async () => {
    await signup('early@example.com');
    await start({ ALLOW_SIGNUP: 'false' });
    expect((await call('GET', '/api/config')).body.allowSignup).toBe(false);
    expect((await signup('late@example.com')).status).toBe(403);
    expect((await login('early@example.com')).status).toBe(200);
  });
  it('only accepts email addresses of the allowed domains', async () => {
    await start({ ALLOWED_EMAIL_DOMAINS: 'example.com, team.example' });
    expect((await signup('one@elsewhere.example')).status).toBeGreaterThanOrEqual(400);
    expect((await signup('two@Team.example')).status).toBe(200);
  });
  it('blocks the sixth sign up from one address within an hour, successes included', async () => {
    for (let index = 0; index < 5; index += 1)
      expect((await signup(`user${index}@example.com`)).status).toBe(200);
    expect((await signup('user5@example.com')).status).toBe(429);
  });
  it('checks at most five of ten parallel wrong passwords for one email', async () => {
    await signup('target@example.com');
    const replies = await Promise.all(
      Array.from({ length: 10 }, () => login('target@example.com', 'wrong-password')),
    );
    expect(replies.filter((reply) => reply.status === 401)).toHaveLength(5);
    expect(replies.filter((reply) => reply.status === 429)).toHaveLength(5);
  });
  it('answers a stale session cookie as signed out instead of an error', async () => {
    const me = await call('GET', '/api/auth/me', undefined, 'design_studio_session=stale');
    expect(me).toMatchObject({ status: 200, body: { user: null } });
  });
});

describe('a name that is taken', () => {
  const taken = { status: 409, body: { error: 'name-used' } };
  // With an invite code, one address may sign up as often as it likes.
  const code = 'fresh-mango-42';
  let count = 0;
  const named = (name: string, email = `person${(count += 1)}@example.com`) =>
    call('POST', '/api/auth/signup', { email, name, password: 'password-1', code });
  beforeEach(() => start({ SIGNUP_CODE: code }));
  const names = async () => (await db.select().from(users)).map((user) => user.name).sort();

  it('is refused, however it is written', async () => {
    expect((await named('Đức Anh')).status).toBe(200);
    for (const name of [
      'Đức Anh',
      'ĐỨC ANH',
      'đức anh',
      '  Đức Anh ',
      'Đức Anh'.normalize('NFD'),
      'ĐỨC ANH'.normalize('NFD'),
    ])
      expect(await named(name), name).toMatchObject({
        ...taken,
        body: {
          error: 'name-used',
          message: 'This name is taken. Use the name that your admin gave you.',
        },
        cookie: '',
      });
    expect((await named('Đức Em')).status).toBe(200);
    expect(await names()).toHaveLength(2);
  });

  it('is stored in one Unicode form', async () => {
    const apart = 'Đặng'.normalize('NFD');
    expect((await named(apart)).status).toBe(200);
    expect(await names()).toEqual([apart.normalize('NFC')]);
    expect(await named('Đặng'.normalize('NFC'))).toMatchObject(taken);
  });

  it('stays taken when its account is switched off', async () => {
    await named('Admin');
    await named('Gone');
    await db.update(users).set({ disabled: true }).where(eq(users.name, 'Gone'));
    expect(await named('gone')).toMatchObject(taken);
  });

  it('may be the email part, which is used when the name is left empty', async () => {
    await named('Lan');
    expect(await named('  ', 'lan@example.org')).toMatchObject(taken);
    expect((await named('', 'mai@example.org')).status).toBe(200);
    expect(await named('MAI')).toMatchObject(taken);
  });

  it('goes to one of two who sign up at the same time', async () => {
    const both = await Promise.all([named('Twin'), named('twin')]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await names()).toHaveLength(1);
  });

  it('is not told to somebody without the invite code', async () => {
    const person = { email: 'a@example.com', name: 'Known', password: 'password-1', code };
    expect((await call('POST', '/api/auth/signup', person)).status).toBe(200);
    const stranger = { ...person, email: 'b@example.com', code: 'wrong-code-1' };
    expect(await call('POST', '/api/auth/signup', stranger)).toMatchObject({
      status: 403,
      body: { error: 'wrong-code' },
    });
  });
});

describe('password change and reset', () => {
  it('requires the current password and keeps only the current session', async () => {
    const first = await signup('change@example.com');
    const second = await login('change@example.com');
    const change = (currentPassword: string) =>
      call('POST', '/api/auth/password', { currentPassword, password: 'password-2' }, first.cookie);
    expect((await change('nope-nope')).status).toBe(400);
    expect((await change('password-1')).status).toBe(200);
    expect((await call('GET', '/api/files', undefined, first.cookie)).status).toBe(200);
    expect((await call('GET', '/api/files', undefined, second.cookie)).status).toBe(401);
    expect((await login('change@example.com', 'password-2')).status).toBe(200);
  });
  it('accepts a reset link once, revokes sessions and rejects expired or replaced links', async () => {
    const admin = await signup('admin@example.com');
    const member = await signup('member@example.com');
    const id = member.body.user.id as string;
    const issue = async () =>
      (await call('POST', `/api/admin/users/${id}/reset`, {}, admin.cookie)).body;
    const use = (token: string, password: string) =>
      call('POST', '/api/auth/reset', { token, password });
    const replaced = await issue();
    const link = await issue();
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect((await use(replaced.token, 'password-x')).status).toBe(400);
    const race = await Promise.all([
      use(link.token, 'password-a'),
      use(link.token, 'password-b'),
    ]);
    expect(race.map((reply) => reply.status).sort()).toEqual([200, 400]);
    expect((await call('GET', '/api/files', undefined, member.cookie)).status).toBe(401);
    expect((await login('member@example.com')).status).toBe(401);
    const expired = await issue();
    await db
      .update(passwordResetTokens)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(passwordResetTokens.userId, id));
    expect((await use(expired.token, 'password-c')).status).toBe(400);
  });
});

describe('administration', () => {
  it('never sends password hashes to the browser', async () => {
    const admin = await signup('admin@example.com');
    const list = await call('GET', '/api/admin/users', undefined, admin.cookie);
    expect(JSON.stringify(list.body)).not.toMatch(/scrypt|passwordHash/);
    expect(list.body[0]).toMatchObject({
      email: 'admin@example.com',
      isAdmin: true,
      disabled: false,
    });
  });
  it('forbids members and applies role changes on the next request', async () => {
    const admin = await signup('admin@example.com');
    const member = await signup('member@example.com');
    const url = `/api/admin/users/${member.body.user.id}`;
    const listAsMember = async () =>
      (await call('GET', '/api/admin/users', undefined, member.cookie)).status;
    expect(await listAsMember()).toBe(403);
    await call('PATCH', url, { isAdmin: true }, admin.cookie);
    expect(await listAsMember()).toBe(200);
    await call('PATCH', url, { isAdmin: false }, admin.cookie);
    expect(await listAsMember()).toBe(403);
  });
  it('keeps one active admin when two admins are removed at the same time', async () => {
    const a = await signup('a@example.com');
    const b = await signup('b@example.com');
    const urlA = `/api/admin/users/${a.body.user.id}`;
    const urlB = `/api/admin/users/${b.body.user.id}`;
    await call('PATCH', urlB, { isAdmin: true }, a.cookie);
    await Promise.all([
      call('PATCH', urlA, { isAdmin: false }, a.cookie),
      call('PATCH', urlB, { isAdmin: false }, b.cookie),
    ]);
    const active = (await db.select().from(users)).filter((user) => user.isAdmin && !user.disabled);
    expect(active).toHaveLength(1);
  });
  it('does not count a disabled admin as the remaining admin', async () => {
    const a = await signup('a@example.com');
    const b = await signup('b@example.com');
    await call('PATCH', `/api/admin/users/${b.body.user.id}`, { isAdmin: true }, a.cookie);
    await call('PATCH', `/api/admin/users/${b.body.user.id}`, { disabled: true }, a.cookie);
    const last = await call('PATCH', `/api/admin/users/${a.body.user.id}`, { isAdmin: false }, a.cookie);
    expect(last.status).toBe(409);
  });
  it('locks a user out: session, open socket and login all stop', async () => {
    const admin = await signup('admin@example.com');
    const member = await signup('member@example.com');
    const file = (
      await db.insert(files).values({ ownerId: member.body.user.id, name: 'Open' }).returning()
    )[0]!;
    const address = await app!.listen({ host: '127.0.0.1', port: 0 });
    const socket = new WebSocket(`${address.replace('http', 'ws')}/sync`, {
      headers: { cookie: member.cookie },
    });
    const messages: string[] = [];
    socket.on('message', (raw) => messages.push(raw.toString()));
    let closeCode = 0;
    socket.on('close', (code) => {
      closeCode = code;
    });
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(
      JSON.stringify({ type: 'join', fileId: file.id, version: '', appVersion: '0.1.0' }),
    );
    await expect.poll(() => messages.some((text) => text.includes('"welcome"'))).toBe(true);
    const url = `/api/admin/users/${member.body.user.id}`;
    expect((await call('PATCH', url, { disabled: true }, admin.cookie)).status).toBe(200);
    await expect.poll(() => closeCode).toBe(1008);
    expect((await call('GET', '/api/files', undefined, member.cookie)).status).toBe(401);
    expect((await login('member@example.com')).status).toBe(401);
    await call('PATCH', url, { disabled: false }, admin.cookie);
    expect((await login('member@example.com')).status).toBe(200);
  });
});

describe('the command that makes an administrator', () => {
  const createAdmin = async (email: string) => {
    const { stdout } = await promisify(execFile)('pnpm', ['admin:create', email], {
      cwd: resolve(import.meta.dirname, '../../../..'),
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    return /reset-password\?token=(\S+)/.exec(stdout)?.[1];
  };
  it('prints a link that lets a new administrator set a password', async () => {
    const token = await createAdmin('a@example.com');
    const reset = await call('POST', '/api/auth/reset', { token, password: 'password-2' });
    expect(reset.status).toBeLessThan(300);
    expect((await login('a@example.com', 'password-2')).body.user.isAdmin).toBe(true);
  }, 30_000);
  it('promotes a member who already has an account', async () => {
    await signup('first@example.com');
    expect((await signup('member@example.com')).body.user.isAdmin).toBe(false);
    await createAdmin('member@example.com');
    expect((await login('member@example.com')).body.user.isAdmin).toBe(true);
  }, 30_000);
});

describe('demo accounts and new files', () => {
  it('makes the first demo person an admin and seeds a new file exactly once', async () => {
    await start({ DEMO_AUTO_LOGIN: '1' });
    const demo = await call('GET', '/api/auth/demo-login?as=1');
    expect(demo.body.user.isAdmin).toBe(true);
    expect((await call('GET', '/api/auth/demo-login?as=2')).body.user.isAdmin).toBe(false);
    const file = (await call('POST', '/api/files', { name: 'Untitled' }, demo.cookie)).body;
    const [first, second] = await Promise.all([
      app!.rooms.open(file.id),
      app!.rooms.open(file.id),
    ]);
    expect(first).toBe(second);
    await app!.rooms.seedFile(file.id, true);
    const types = first.doc.getNodeIds().map((id) => first.doc.getNode(id, false)!.type);
    expect(types.filter((type) => type === 'PAGE')).toHaveLength(1);
    expect(types.filter((type) => type === 'FRAME')).toHaveLength(1);
  });
  it('gives the demo people the password of this start, so the login form works', async () => {
    await start({ DEMO_AUTO_LOGIN: '1', DEMO_PASSWORD: 'first-start' });
    expect((await login('demo1@example.com', 'first-start')).body.user.isAdmin).toBe(true);
    expect((await login('demo3@example.com', 'first-start')).body.user.isAdmin).toBe(false);
    await start({ DEMO_AUTO_LOGIN: '1', DEMO_PASSWORD: 'second-start' });
    expect((await login('demo1@example.com', 'first-start')).status).toBe(401);
    expect((await login('demo2@example.com', 'second-start')).status).toBe(200);
  });
  it('creates no demo people without the demo', async () => {
    await start({ DEMO_PASSWORD: 'first-start' });
    expect((await login('demo1@example.com', 'first-start')).status).toBe(401);
  });
  it('starts an ordinary file with one empty page outside the demo', async () => {
    const person = await signup('person@example.com');
    const file = (await call('POST', '/api/files', { name: 'Untitled' }, person.cookie)).body;
    const room = await app!.rooms.open(file.id);
    expect(room.doc.getNodeIds().map((id) => room.doc.getNode(id, false)!.type)).toEqual(['PAGE']);
  });
});
