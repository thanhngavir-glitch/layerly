import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { emptyTables, openTestDatabase, SERVER_URL } from './test-database.js';

const CODE = 'fresh-mango-42';
let db: Database;
let sql: SqlClient;
let app: DesignStudioApp | undefined;
let log = '';
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-public-'));
const staticDir = join(dataDir, 'web');

async function start(settings: Record<string, string> = {}): Promise<DesignStudioApp> {
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: SERVER_URL,
    DATA_DIR: dataDir,
    ...settings,
  });
  app = await buildApp({ config, db, staticDir, logStream: { write: (line) => void (log += line) } });
  return app;
}
beforeAll(async () => {
  mkdirSync(staticDir);
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>App</title>');
  ({ db, sql } = await openTestDatabase('design_studio_public_test'));
});
beforeEach(async () => {
  log = '';
  await emptyTables(sql, 'users');
});
afterEach(async () => {
  await app?.close();
  app = undefined;
});
afterAll(() => closeDatabase(sql));

const signUp = (code?: string, more: { email?: string; from?: string } = {}) => {
  // The email as the name, because no two sign-ups may have one name.
  const email = more.email ?? `${randomUUID()}@example.com`;
  return app!.inject({
    method: 'POST',
    url: '/api/auth/signup',
    headers: more.from ? { 'x-forwarded-for': more.from } : {},
    payload: { email, name: email, password: 'long enough', code },
  });
};

describe('invite code', () => {
  it('is needed by everyone, also by the first person', async () => {
    await start({ SIGNUP_CODE: CODE });
    expect((await app!.inject('/api/config')).json()).toMatchObject({ needsSignupCode: true });
    for (const code of [undefined, '', 'wrong-code-1', CODE.toUpperCase(), `${CODE}x`]) {
      const refused = await signUp(code);
      expect([refused.statusCode, refused.json().error]).toEqual([403, 'wrong-code']);
      expect(refused.headers['set-cookie']).toBeUndefined();
    }
    const first = await signUp(` ${CODE} `);
    expect(first.statusCode).toBe(200);
    expect(first.json().user.isAdmin).toBe(true);
  });
  it('is not needed without the setting', async () => {
    await start();
    expect((await app!.inject('/api/config')).json()).toMatchObject({ needsSignupCode: false });
    expect((await signUp()).statusCode).toBe(200);
  });
  it('does not reveal which emails have an account', async () => {
    await start({ SIGNUP_CODE: CODE });
    await signUp(CODE, { email: 'known@example.com' });
    expect((await signUp('wrong-code-1', { email: 'known@example.com' })).json().error).toBe('wrong-code');
    expect((await signUp(CODE, { email: 'known@example.com' })).json().error).toBe('email-used');
  });
  it('cannot be guessed by trying many, not even at the same time', async () => {
    await start({ SIGNUP_CODE: CODE, LOGIN_IP_MAX: '4' });
    const tries = await Promise.all(Array.from({ length: 10 }, (_, index) => signUp(`wrong-code-${index}`)));
    expect(tries.filter(({ statusCode }) => statusCode === 403)).toHaveLength(4);
    expect(tries.filter(({ statusCode }) => statusCode === 429)).toHaveLength(6);
    expect((await signUp(CODE)).statusCode).toBe(429);
  });
  it('lets a whole team sign up from one address', async () => {
    await start({ SIGNUP_CODE: CODE, LOGIN_IP_MAX: '4' });
    for (let count = 0; count < 8; count += 1) expect((await signUp(CODE)).statusCode).toBe(200);
  });
  it('is given to admins only', async () => {
    await start({ SIGNUP_CODE: CODE });
    const cookieOf = async () => {
      const [cookie] = [(await signUp(CODE)).headers['set-cookie']].flat();
      return cookie!.split(';')[0]!;
    };
    const [admin, member] = [await cookieOf(), await cookieOf()];
    const ask = (cookie = '') => app!.inject({ url: '/api/admin/invite', headers: { cookie } });
    const given = await ask(admin);
    expect(given.json()).toEqual({ code: CODE });
    expect(given.headers['cache-control']).toBe('no-store');
    for (const [cookie, status] of [
      [member, 403],
      [undefined, 401],
    ] as const) {
      const refused = await ask(cookie);
      expect(refused.statusCode).toBe(status);
      expect(refused.body).not.toContain(CODE);
    }
    expect((await app!.inject('/api/config')).body).not.toContain(CODE);
    expect(log).toContain('/api/admin/invite');
    expect(log).not.toContain(CODE);
  });
  it('never gets into the log', async () => {
    await start({ SIGNUP_CODE: CODE });
    await signUp(CODE);
    await signUp('wrong-code-1');
    expect((await app!.inject(`/signup?code=${CODE}`)).statusCode).toBe(200);
    await app!.inject(`/api/unknown?code=${CODE}`);
    await app!.inject('/reset-password?token=secret-token');
    expect(log).toContain('/signup');
    for (const secret of [CODE, 'wrong-code-1', 'secret-token', 'long enough'])
      expect(log).not.toContain(secret);
  });
  it('has to be long enough', () => {
    expect(() => loadConfig({ SIGNUP_CODE: 'abc' })).toThrow(/at least 8/);
  });
});

describe('visitors behind a proxy', () => {
  it('are counted one by one when the proxy is trusted', async () => {
    await start({ SIGNUP_CODE: CODE, LOGIN_IP_MAX: '2', TRUST_PROXY: 'true' });
    for (let count = 0; count < 3; count += 1) await signUp('wrong-code-1', { from: '203.0.113.7' });
    expect((await signUp(CODE, { from: '203.0.113.7' })).statusCode).toBe(429);
    expect((await signUp(CODE, { from: '203.0.113.8' })).statusCode).toBe(200);
    // What the visitor wrote comes before the address that the proxy added.
    expect((await signUp(CODE, { from: '198.51.100.1, 203.0.113.7' })).statusCode).toBe(429);
  });
  it('cannot make up an address when there is no proxy', async () => {
    await start({ SIGNUP_CODE: CODE, LOGIN_IP_MAX: '2' });
    for (let count = 0; count < 3; count += 1)
      await signUp('wrong-code-1', { from: `203.0.113.${count}` });
    expect((await signUp(CODE, { from: '203.0.113.99' })).statusCode).toBe(429);
    expect(log).not.toContain('203.0.113');
  });
  it('cannot make up an address when they reach the app past the proxy', async () => {
    await start({ TRUST_PROXY: 'true' });
    const { request } = await new Promise<{ request: { ip: string } }>((resolve) => {
      app!.addHook('onRequest', async (request) => resolve({ request: { ip: request.ip } }));
      void app!.inject({
        url: '/healthz',
        remoteAddress: '192.168.1.77',
        headers: { 'x-forwarded-for': '203.0.113.5' },
      });
    });
    expect(request.ip).toBe('192.168.1.77');
  });
});

describe('links for other people', () => {
  it('use the public address, then the first own one', async () => {
    const origin = async (settings: Record<string, string>) => {
      await start(settings);
      const { shareOrigin } = (await app!.inject('/api/config')).json();
      await app!.close();
      return shareOrigin;
    };
    const lan = 'https://192.168.1.20:4422, https://studio.local:4422';
    expect(await origin({ APP_ORIGIN: lan })).toBe('https://192.168.1.20:4422');
    expect(await origin({ APP_ORIGIN: lan, PUBLIC_ORIGIN: 'https://design.example.com' })).toBe(
      'https://design.example.com',
    );
    expect(await origin({})).toBeUndefined();
  });
});

describe('without an account', () => {
  const OPEN = new Set([
    'GET /healthz',
    'GET /api/config',
    'GET /api/auth/me',
    'GET /api/auth/demo-login',
    // Signing in with VTC starts here and comes back here; both have their own tests.
    'GET /api/auth/vtc',
    'GET /api/auth/vtc/continue',
    'POST /api/auth/login',
    'POST /api/auth/signup',
    'POST /api/auth/logout',
    'POST /api/auth/reset',
    // Asks for the session once a file is joined, which has its own test.
    'GET /sync',
    'GET /*',
  ]);
  it('nothing answers except what is needed to get in', async () => {
    const { routes } = await start();
    const closed = routes.filter(
      ({ method, url }) => method !== 'HEAD' && method !== 'OPTIONS' && !OPEN.has(`${method} ${url}`),
    );
    expect(closed.length).toBeGreaterThan(25);
    for (const { method, url } of closed) {
      const response = await app!.inject({
        method: method as 'GET',
        url: url.replace(/:hash/, 'a'.repeat(64)).replace(/:n\b/, '1').replace(/:\w+/g, randomUUID()),
        ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });
  it('the sample people are not there unless this is a demo', async () => {
    await start();
    expect((await app!.inject('/api/auth/demo-login?as=1')).statusCode).toBe(404);
    expect((await app!.inject('/api/config')).body).not.toContain('demo');
  });
  it('the realtime connection is closed', async () => {
    await start();
    await app!.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app!.server.address() as AddressInfo;
    const { default: WebSocket } = await import('ws');
    const reason = await new Promise((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`);
      const join = { type: 'join', fileId: randomUUID(), version: '', appVersion: '0.1.0' };
      socket.on('open', () => socket.send(JSON.stringify(join)));
      socket.on('close', (_code, text) => resolve(text.toString()));
    });
    expect(reason).toBe('unauthorized');
  });
});
