import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { users } from '../db/schema.js';
import { encodeSsoUserData } from '../modules/vtc-sso/triple-des.js';
import { emptyTables, openTestDatabase, SERVER_URL } from './test-database.js';

const PRIVATE_KEY = 'test-private-key-not-real';
const ORIGIN = 'https://design.example.com';
const RETURN = `${ORIGIN}/api/auth/vtc/continue`;
const VTC = {
  VTC_SSO_BASE_URL: 'https://sso.example.com/sso',
  VTC_SSO_SERVICE_ID: 'made-up-service',
  VTC_SSO_PRIVATE_KEY: PRIVATE_KEY,
  PUBLIC_ORIGIN: ORIGIN,
};
const FAILED = '/login?problem=vtc-failed';

let db: Database;
let sql: SqlClient;
let databaseUrl: string;
let app: DesignStudioApp | undefined;
let log = '';
let tickets = 0;
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-vtc-'));

async function stop(): Promise<void> {
  await app?.close();
  app = undefined;
}
async function start(settings: Record<string, string> = VTC): Promise<void> {
  await stop();
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: SERVER_URL,
    DATA_DIR: dataDir,
    ...settings,
  });
  app = await buildApp({ config, db, logStream: { write: (line) => void (log += line) } });
}

type Person = { userId?: string; email?: string };
/** A ticket like a new one of the SSO: every one of them has its own login time. */
function ticket({ userId = '10482', email = 'a.b@example.com' }: Person = {}): string {
  // The milliseconds tell them apart, however long a test takes between two of them.
  tickets = (tickets + 1) % 1000;
  const second = Math.floor(Date.now() / 1000) - 1;
  const local = new Date(second * 1000 + tickets + 7 * 3_600_000);
  return encodeSsoUserData(PRIVATE_KEY, 'test-public-key-not-real', {
    email,
    userId,
    requestLoginDateTime: local.toISOString().slice(0, 23).replace('T', ' '),
    requestIp: '10.0.0.1',
  });
}

const cookiesOf = (header: string | string[] | undefined) => [header ?? []].flat();
const cookieNamed = (header: string | string[] | undefined, name: string) =>
  cookiesOf(header)
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.split(';')[0] ?? '';

/** The browser leaves for the SSO. */
async function leave(next?: string) {
  const response = await app!.inject({
    url: `/api/auth/vtc${next === undefined ? '' : `?${new URLSearchParams({ next })}`}`,
  });
  expect(response.statusCode).toBe(302);
  const address = new URL(response.headers.location as string);
  const returnUrl = address.searchParams.get('url')!;
  const nonce = new URL(returnUrl).searchParams.get('n')!;
  const cookie = cookieNamed(response.headers['set-cookie'], 'design_studio_vtc');
  return { response, address, returnUrl, nonce, cookie };
}

type Back = { ud?: string; url?: string; cookie?: string; r?: string };
/** The SSO sends the browser back. */
async function comeBack({ ud, url, cookie, r = '1' }: Back) {
  const query = new URLSearchParams({ r, ...(ud && { ud }), ...(url && { url }) });
  const response = await app!.inject({
    url: `/api/auth/vtc/continue?${query}`,
    headers: cookie ? { cookie } : {},
  });
  return {
    response,
    to: response.headers.location as string,
    session: cookieNamed(response.headers['set-cookie'], 'design_studio_session'),
  };
}

async function signIn(person: Person = {}, next?: string) {
  const { returnUrl, cookie } = await leave(next);
  return comeBack({ ud: ticket(person), url: returnUrl, cookie });
}

const me = async (session: string) =>
  (await app!.inject({ url: '/api/auth/me', headers: { cookie: session } })).json();
const post = (url: string, payload: object, cookie?: string) =>
  app!.inject({ method: 'POST', url, payload, headers: cookie ? { cookie } : {} });
async function signUp(email: string, name = email) {
  const response = await post('/api/auth/signup', { email, name, password: 'password-1' });
  expect(response.statusCode).toBe(200);
  return {
    id: response.json().user.id as string,
    session: cookieNamed(response.headers['set-cookie'], 'design_studio_session'),
  };
}
const logIn = (email: string) => post('/api/auth/login', { email, password: 'password-1' });
const accounts = () => db.select().from(users).orderBy(users.createdAt);

beforeAll(async () => {
  ({ db, sql, url: databaseUrl } = await openTestDatabase('design_studio_vtc_test'));
});
beforeEach(async () => {
  await stop();
  await emptyTables(sql, 'users');
  log = '';
  await start();
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await stop();
  await closeDatabase(sql);
});

describe('leaving for the SSO', () => {
  it('names the service, the way back and a nonce that the browser keeps too', async () => {
    const { response, address, nonce, returnUrl, cookie } = await leave();
    expect(address.origin + address.pathname).toBe('https://sso.example.com/sso/Login/');
    expect(Object.fromEntries(address.searchParams)).toEqual({
      id: 'made-up-service',
      url: `${RETURN}?n=${nonce}`,
      continue: RETURN,
      m: '1',
    });
    expect(returnUrl).toBe(`${RETURN}?n=${nonce}`);
    expect(nonce).toMatch(/^[\w-]{32}$/);
    expect(cookie).toBe(`design_studio_vtc=${nonce}`);
    expect((await app!.inject('/api/config')).json()).toMatchObject({ vtcSignIn: true });
    const [header] = cookiesOf(response.headers['set-cookie']);
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/auth/vtc', 'Max-Age=600'])
      expect(header!.split('; ')).toContain(flag);
  });

  it('stops after 30 starts in a minute from one address', async () => {
    for (let count = 0; count < 30; count += 1) await leave();
    for (const [query, to] of [
      ['', '/login?problem=rate-limited'],
      ['?next=%2Fs%2Fabc123', '/login?problem=rate-limited&next=%2Fs%2Fabc123'],
      ['?next=%2F%2Fevil.example.com', '/login?problem=rate-limited'],
    ]) {
      const refused = await app!.inject({ url: `/api/auth/vtc${query}` });
      expect([refused.statusCode, refused.headers.location]).toEqual([302, to]);
      expect(refused.headers['set-cookie']).toBeUndefined();
    }
    const other = await app!.inject({ url: '/api/auth/vtc', remoteAddress: '203.0.113.9' });
    expect(other.headers.location).toContain('https://sso.example.com/');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_001 });
    await leave();
  });

  it('is not there without the settings', async () => {
    await start({});
    for (const url of ['/api/auth/vtc', '/api/auth/vtc/continue?r=1']) {
      const response = await app!.inject({ url });
      expect(response.statusCode).toBe(404);
      expect(response.headers['set-cookie']).toBeUndefined();
    }
    expect((await app!.inject('/api/config')).body).not.toContain('vtc');
  });
});

describe('the account of a VTC user', () => {
  it('is made at the first sign-in, without password', async () => {
    const { response, to, session } = await signIn({ email: 'A.B@Example.com' });
    expect([response.statusCode, to]).toEqual([302, '/files']);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(cookiesOf(response.headers['set-cookie']).join()).toContain('design_studio_vtc=;');
    const user = await me(session);
    expect(user).toMatchObject({ email: 'a.b@example.com', name: 'a.b' });
    expect(await accounts()).toMatchObject([{ vtcUserId: '10482', passwordHash: null }]);
    expect(JSON.stringify(user)).not.toContain('10482');
  });

  it('does not tell the browser the VTC ID, also not to admins', async () => {
    const admin = await signUp('admin@example.com');
    await signIn({ userId: '9007199254740993' });
    expect((await accounts())[1]).toMatchObject({ vtcUserId: '9007199254740993' });
    const list = await app!.inject({ url: '/api/admin/users', headers: { cookie: admin.session } });
    expect(list.json()).toHaveLength(2);
    expect(list.body).not.toContain('9007199254740993');
  });

  it('is admin when it is the first one, and the second is not', async () => {
    const first = await signIn();
    expect(await me(first.session)).toMatchObject({ isAdmin: true });
    const second = await signIn({ userId: '2', email: 'second@example.com' });
    expect(await me(second.session)).toMatchObject({ isAdmin: false });
  });

  it('shares the one first admin with a sign-up at the same time', async () => {
    const { returnUrl, cookie } = await leave();
    await Promise.all([
      comeBack({ ud: ticket(), url: returnUrl, cookie }),
      signUp('typed@example.com'),
    ]);
    const made = await accounts();
    expect(made).toHaveLength(2);
    expect(made.filter(({ isAdmin }) => isAdmin)).toHaveLength(1);
  });

  it('does not become admin when there is one, whether new or joined', async () => {
    await signUp('admin@example.com');
    await signUp('old@example.com');
    await signIn();
    await signIn({ userId: '2', email: 'old@example.com' });
    expect((await accounts()).map(({ isAdmin }) => isAdmin)).toEqual([true, false, false]);
  });

  it('keeps the role of the account that it joins', async () => {
    await signUp('admin@example.com');
    const lead = await signUp('lead@example.com');
    await db.update(users).set({ role: 'lead' }).where(eq(users.id, lead.id));
    const joinedLead = await signIn({ email: 'lead@example.com' });
    expect(await me(joinedLead.session)).toMatchObject({ role: 'lead', isAdmin: false });
    const joinedAdmin = await signIn({ userId: '2', email: 'admin@example.com' });
    expect(await me(joinedAdmin.session)).toMatchObject({ role: 'admin', isAdmin: true });
  });

  it('becomes admin by joining when there is no admin at all', async () => {
    const old = await signUp('a.b@example.com');
    await db.update(users).set({ isAdmin: false });
    expect(await me((await signIn()).session)).toMatchObject({ id: old.id, isAdmin: true });
  });

  it('keeps what it has at later sign-ins, also when there is no admin', async () => {
    await signIn();
    await db.update(users).set({ isAdmin: false });
    expect(await me((await signIn()).session)).toMatchObject({ isAdmin: false });
  });

  it('is found by the VTC ID, and keeps its first email', async () => {
    const first = await me((await signIn()).session);
    const again = await me((await signIn({ email: 'new.address@example.com' })).session);
    expect(again).toMatchObject({ id: first.id, email: 'a.b@example.com', name: 'a.b' });
    expect(await accounts()).toHaveLength(1);
  });

  it('is one for two first sign-ins at the same time', async () => {
    const [one, two] = [await leave(), await leave()];
    const done = await Promise.all(
      [one, two].map(({ returnUrl, cookie }) => comeBack({ ud: ticket(), url: returnUrl, cookie })),
    );
    expect(done.map(({ to }) => to)).toEqual(['/files', '/files']);
    expect(await accounts()).toHaveLength(1);
  });

  it('may have the name of another account', async () => {
    await signUp('someone@example.org', 'a.b');
    expect((await signIn()).to).toBe('/files');
    expect((await accounts()).map(({ name }) => name)).toEqual(['a.b', 'a.b']);
  });

  it('joins the password account with the same email, and ends what was open before', async () => {
    const admin = await signUp('admin@example.com');
    const old = await signUp('a.b@example.com', 'Typed Name');
    const link = await post(`/api/admin/users/${old.id}/reset`, {}, admin.session);
    const { session } = await signIn();
    expect(await me(session)).toMatchObject({ id: old.id, name: 'Typed Name' });
    expect((await accounts())[1]).toMatchObject({ vtcUserId: '10482', passwordHash: null });
    expect((await logIn('a.b@example.com')).statusCode).toBe(401);
    expect(await me(old.session)).toEqual({ user: null });
    const reset = await post('/api/auth/reset', {
      token: link.json().token,
      password: 'password-2',
    });
    expect(reset.statusCode).toBe(400);
    // Other people stay signed in.
    expect(await me(admin.session)).toMatchObject({ id: admin.id });
  });

  it(
    'closes open connections when it joins, and not at later sign-ins',
    { timeout: 30_000 },
    async () => {
      const old = await signUp('a.b@example.com');
      await app!.listen({ port: 0, host: '127.0.0.1' });
      const { port } = app!.server.address() as AddressInfo;
      const connect = async (cookie: string) => {
        const file = (await post('/api/files', { name: 'Open' }, cookie)).json();
        const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`, {
          headers: { cookie, origin: ORIGIN },
        });
        const heard: string[] = [];
        socket.on('message', (data) => heard.push(JSON.parse(String(data)).type));
        const closed = new Promise<string>((done) =>
          socket.on('close', (_code, reason) => done(String(reason))),
        );
        socket.on('open', () =>
          socket.send(
            JSON.stringify({ type: 'join', fileId: file.id, version: '', appVersion: '0.1.0' }),
          ),
        );
        await vi.waitFor(() => expect(heard.length).toBeGreaterThan(0), { timeout: 10_000 });
        return { socket, heard, closed };
      };
      const before = await connect(old.session);
      const { session } = await signIn();
      expect(await before.closed).toBe('session revoked');

      const after = await connect(session);
      await signIn();
      after.socket.send(JSON.stringify({ type: 'ping' }));
      await vi.waitFor(() => expect(after.heard).toContain('pong'), { timeout: 10_000 });
      after.socket.close();
    },
  );

  it('is not given to a second VTC ID with the same email', async () => {
    await signIn();
    const refused = await signIn({ userId: '20000' });
    expect(refused.to).toBe('/login?problem=vtc-conflict');
    expect(refused.session).toBe('');
    expect(await accounts()).toMatchObject([{ vtcUserId: '10482' }]);
  });

  it('does not open when it is switched off', async () => {
    const old = await signUp('old@example.com');
    await signIn();
    await db.update(users).set({ disabled: true });
    for (const person of [{}, { userId: '2', email: 'old@example.com' }]) {
      const refused = await signIn(person, '/s/abc123');
      expect(refused.to).toBe('/login?problem=disabled&next=%2Fs%2Fabc123');
      expect(refused.session).toBe('');
    }
    const kept = (await db.select().from(users).where(eq(users.id, old.id)))[0]!;
    expect(kept.vtcUserId).toBeNull();
    expect(kept.passwordHash).not.toBeNull();
  });

  it('is not stopped by the rules of the sign-up form', async () => {
    await start({
      ...VTC,
      ALLOW_SIGNUP: 'false',
      SIGNUP_CODE: 'fresh-mango-42',
      ALLOWED_EMAIL_DOMAINS: 'example.org',
    });
    expect((await signIn()).to).toBe('/files');
  });

  it('stays admin when admin:create made it', async () => {
    const made = await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'src/admin-create.ts', 'a.b@example.com'],
      {
        cwd: resolve(import.meta.dirname, '../..'),
        env: { PATH: process.env.PATH, ENV_FILE: '/nowhere', DATABASE_URL: databaseUrl },
      },
    );
    expect(made.stdout).toContain('Admin ready');
    expect(await me((await signIn()).session)).toMatchObject({ isAdmin: true, name: 'a.b' });
    expect(await accounts()).toHaveLength(1);
  }, 30_000);

  it('has its name stored in one Unicode form, like every account', async () => {
    // "đặng" with its marks as signs of their own.
    const apart = 'đặng'.normalize('NFD');
    const whole = apart.normalize('NFC');
    expect(apart).not.toBe(whole);
    await signUp('typed@example.com', ` ${apart} `);
    await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'src/admin-create.ts', `${apart}@example.org`],
      {
        cwd: resolve(import.meta.dirname, '../..'),
        env: { PATH: process.env.PATH, ENV_FILE: '/nowhere', DATABASE_URL: databaseUrl },
      },
    );
    expect((await accounts()).map(({ name }) => name)).toEqual([whole, whole]);
  }, 30_000);
});

describe('the page to go on to', () => {
  it.each([
    '/s/abc123',
    '/editor/1f0c-22',
    '/editor/1f0c?thread=9a',
    '/psd/1f0c',
    '/psd/folder/1f',
  ])('is kept: %s', async (next) => {
    expect((await signIn({}, next)).to).toBe(next);
  });

  it.each([
    '//evil.example.com',
    '/\\evil.example.com',
    'https://evil.example.com/editor/1',
    '/api/files',
    '/s/../api/files',
    '/editor/1\n//evil.example.com',
    '',
  ])('is left out: %j', async (next) => {
    expect((await signIn({}, next)).to).toBe('/files');
  });
});

describe('a way back that is not the one that was started', () => {
  const elsewhere = (nonce: string) => [
    `https://evil.example.com/api/auth/vtc/continue?n=${nonce}`,
    `${ORIGIN}/api/auth/vtc?n=${nonce}`,
    'not an address',
  ];

  it('is refused and leaves the ticket unused', async () => {
    const mine = await leave('/s/abc123');
    const theirs = await leave();
    const ud = ticket();
    const { returnUrl: url, cookie } = mine;
    const unknown = 'x'.repeat(32);
    const cases: [Back, string][] = [
      [{ url }, 'no_cookie'],
      [{ cookie }, 'no_url'],
      [{ url: `${RETURN}?n=${unknown}`, cookie }, 'other_nonce'],
      [{ url: `${RETURN}?n=${unknown}`, cookie: `design_studio_vtc=${unknown}` }, 'unknown_nonce'],
      [{ url, cookie: theirs.cookie }, 'other_nonce'],
      ...elsewhere(mine.nonce).map((other): [Back, string] => [
        { url: other, cookie },
        'other_url',
      ]),
    ];
    for (const [change, reason] of cases) {
      log = '';
      const refused = await comeBack({ ud, ...change });
      expect([refused.to, refused.session], JSON.stringify(change)).toEqual([FAILED, '']);
      expect(log, JSON.stringify(change)).toContain(`"reason":"${reason}"`);
      expect(log).not.toContain(mine.nonce);
    }
    // None of this used up the nonce or the ticket.
    expect((await comeBack({ ud, url, cookie })).to).toBe('/s/abc123');
  });

  it('works once', async () => {
    const { returnUrl: url, cookie } = await leave();
    expect((await comeBack({ ud: ticket(), url, cookie })).to).toBe('/files');
    const ud = ticket();
    log = '';
    expect((await comeBack({ ud, url, cookie })).to).toBe(FAILED);
    expect(log).toContain('"reason":"unknown_nonce"');
    const fresh = await leave();
    expect((await comeBack({ ud, url: fresh.returnUrl, cookie: fresh.cookie })).to).toBe('/files');
  });

  it('is too late after 10 minutes', async () => {
    const { returnUrl: url, cookie } = await leave();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 600_001 });
    const ud = ticket();
    expect((await comeBack({ ud, url, cookie })).to).toBe(FAILED);
    const fresh = await leave();
    expect((await comeBack({ ud, url: fresh.returnUrl, cookie: fresh.cookie })).to).toBe('/files');
  });

  it('is answered when a part comes twice', async () => {
    const { returnUrl, cookie } = await leave();
    const twice = `url=${encodeURIComponent(returnUrl)}&url=${encodeURIComponent(returnUrl)}`;
    const response = await app!.inject({
      url: `/api/auth/vtc/continue?r=1&ud=a&ud=b&${twice}`,
      headers: { cookie },
    });
    expect([response.statusCode, response.headers.location]).toEqual([302, FAILED]);
  });
});

describe('a refused ticket', () => {
  it('leads to the login page, and the log has the reason and no private part', async () => {
    const secrets: string[] = [];
    for (const change of [{ r: '0' }, { ud: 'bm90IGEgdGlja2V0ISE=' }]) {
      const { returnUrl, cookie, nonce } = await leave('/editor/1f0c');
      const ud = ticket({ email: 'private.person@example.com' });
      secrets.push(nonce, ud, encodeURIComponent(ud), change.ud ?? ud);
      const refused = await comeBack({ ud, url: returnUrl, cookie, ...change });
      expect(refused.to).toBe(`${FAILED}&next=%2Feditor%2F1f0c`);
      expect(refused.session).toBe('');
      expect(refused.response.headers['cache-control']).toBe('no-store');
    }
    const used = ticket({ email: 'private.person@example.com' });
    secrets.push(used, encodeURIComponent(used), 'private.person');
    for (let round = 0; round < 2; round += 1) {
      const { returnUrl, cookie, nonce } = await leave();
      secrets.push(nonce);
      await comeBack({ ud: used, url: returnUrl, cookie });
    }
    expect(await accounts()).toHaveLength(1);
    for (const reason of ['sso_failed', 'decrypt_failed', 'replayed'])
      expect(log).toContain(`"reason":"${reason}"`);
    expect(log).toContain('"timeShape":"dddd-dd-dd dd:dd:dd.ddd"');
    for (const secret of secrets) expect(log).not.toContain(secret);
  });

  it('keeps the email out of the log when the database fails', async () => {
    const { returnUrl, cookie } = await leave();
    await sql`ALTER TABLE users RENAME TO users_away`;
    try {
      const failed = await comeBack({
        ud: ticket({ email: 'private.person@example.com' }),
        url: returnUrl,
        cookie,
      });
      expect([failed.to, failed.session]).toEqual([FAILED, '']);
    } finally {
      await sql`ALTER TABLE users_away RENAME TO users`;
    }
    expect(log).toContain('vtc_sign_in_failed');
    expect(log).not.toContain('private.person');
  });
});
