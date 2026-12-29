import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { planeConnection } from '../db/schema.js';
import { checkKey } from '../modules/plane/client.js';
import { openKey, sealKey } from '../modules/plane/key-box.js';
import { BUSY, fakePlane, PLANE_KEY, WORKSPACE_ID } from './fake-plane.js';
import { emptyTables, openTestDatabase, SERVER_URL } from './test-database.js';

const SECRET = '0123456789abcdef'.repeat(4);
const KEY = PLANE_KEY;
const PATH = '/api/plugins/plane';
const NOT_PLANE = { error: 'not_plane', message: 'This address does not answer like Plane.' };
const BAD_KEY = { error: 'invalid_key', message: 'Plane does not accept this key.' };

/** The same text with one bit of one byte changed. */
function changed(sealed: string, at: number): string {
  const bytes = Buffer.from(sealed, 'base64');
  bytes[at < 0 ? bytes.length + at : at]! ^= 1;
  return bytes.toString('base64');
}

describe('a key that is kept', () => {
  it('comes back the same', () => {
    expect(openKey(SECRET, sealKey(SECRET, KEY))).toBe(KEY);
  });

  it('gives another text each time, which does not hold the key', () => {
    const [one, two] = [sealKey(SECRET, KEY), sealKey(SECRET, KEY)];
    expect(one).not.toBe(two);
    for (const sealed of [one, two])
      expect(Buffer.from(sealed, 'base64').toString()).not.toContain('made-up');
  });

  it('is refused after a change of the start, the middle or the end of the text', () => {
    const sealed = sealKey(SECRET, KEY);
    for (const at of [0, 12, -1]) expect(() => openKey(SECRET, changed(sealed, at))).toThrow();
  });

  it('is refused when the text is cut short or is not such a text at all', () => {
    const sealed = Buffer.from(sealKey(SECRET, KEY), 'base64');
    for (const length of [0, 11, 28, sealed.length - 1])
      expect(() => openKey(SECRET, sealed.subarray(0, length).toString('base64'))).toThrow();
    expect(() => openKey(SECRET, 'not a sealed key')).toThrow();
  });

  it('is refused with another secret', () => {
    expect(() => openKey('f'.repeat(64), sealKey(SECRET, KEY))).toThrow();
  });
});

describe('the connection to Plane', () => {
  let db: Database;
  let sql: SqlClient;
  let app: DesignStudioApp;
  let plane: Awaited<ReturnType<typeof fakePlane>>;
  let admin: string;
  let member: string;
  let log = '';
  /** Every answer of the server, to look for the key in them. */
  let answers = '';
  const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-plane-'));

  async function start(secret = SECRET): Promise<void> {
    await app?.close();
    const config = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: SERVER_URL,
      DATA_DIR: dataDir,
      PLUGIN_KEY_SECRET: secret,
    });
    app = await buildApp({ config, db, logStream: { write: (line) => void (log += line) } });
  }
  const signUp = async (name: string) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: `${name}@example.com`, name, password: 'long enough' },
    });
    return [response.headers['set-cookie']].flat()[0]!.split(';')[0]!;
  };
  const ask = async (method: 'GET' | 'PUT' | 'DELETE', payload?: object, cookie = admin) => {
    const response = await app.inject({ method, url: PATH, payload, headers: { cookie } });
    answers += response.body + JSON.stringify(response.headers);
    return response;
  };
  const connect = (address = plane.address, key = KEY) => ask('PUT', { address, key });
  const rows = () => db.select().from(planeConnection);
  const seen = async () => (await ask('GET')).json();

  beforeAll(async () => {
    ({ db, sql } = await openTestDatabase('design_studio_plane_test'));
  });
  beforeEach(async () => {
    log = '';
    answers = '';
    await emptyTables(sql, 'users', 'plane_connection');
    plane = await fakePlane();
    await start();
    // The first person is the admin.
    admin = await signUp('admin');
    member = await signUp('member');
  });
  afterEach(async () => {
    await plane.close();
    expect(log).not.toContain('made-up-key');
    expect(answers).not.toContain('made-up-key');
  });
  afterAll(async () => {
    await app?.close();
    await closeDatabase(sql);
  });

  it('is made with the right key, which the table does not hold as text', async () => {
    expect(await seen()).toEqual({ state: 'off' });
    const response = await connect();
    expect([response.statusCode, response.json()]).toEqual([
      200,
      { state: 'on', address: plane.address },
    ]);
    expect(await seen()).toEqual({ state: 'on', address: plane.address });
    expect(plane.requests).toEqual([{ method: 'GET', path: '/api/v1/layerly/', key: KEY }]);
    const [row, ...more] = await rows();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ address: plane.address, workspaceId: WORKSPACE_ID });
    expect(JSON.stringify(row)).not.toContain('made-up-key');
    expect(openKey(SECRET, row!.encryptedKey)).toBe(KEY);
  });

  it('replaces the earlier one, so that there is never a second', async () => {
    await connect();
    const other = await fakePlane();
    expect((await connect(other.address)).statusCode).toBe(200);
    expect(await rows()).toHaveLength(1);
    expect(await seen()).toEqual({ state: 'on', address: other.address });
    await other.close();
  });

  it('takes an address with spaces around it and a last slash, and a key with spaces', async () => {
    const response = await connect(`  ${plane.address}//  `, `  ${KEY}\n`);
    expect(response.json()).toEqual({ state: 'on', address: plane.address });
    expect(plane.requests[0]).toMatchObject({ path: '/api/v1/layerly/', key: KEY });
    expect(openKey(SECRET, (await rows())[0]!.encryptedKey)).toBe(KEY);
  });

  it.each([
    '',
    'plane.example.com',
    'ftp://plane.example.com',
    'http:plane.example.com',
    'https://',
  ])('is not tried with an address that is not http or https: "%s"', async (address) => {
    const response = await connect(address);
    expect([response.statusCode, response.json()]).toEqual([
      400,
      {
        error: 'invalid_address',
        message: 'Enter an address that starts with http:// or https://.',
      },
    ]);
    expect(plane.requests).toEqual([]);
  });

  it.each(['someone:marked@', 'someone@', ':marked@'])(
    'is not tried with a name or password in the address: %s',
    async (who) => {
      const response = await connect(plane.address.replace('//', `//${who}`));
      expect([response.statusCode, response.json().error]).toEqual([400, 'invalid_address']);
      expect(response.body).not.toContain('marked');
      expect(plane.requests).toEqual([]);
      expect(await rows()).toEqual([]);
    },
  );

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['with a Vietnamese letter', 'plane_layerly_made-up-key-Đ'],
    ['with a line break inside', 'plane_layerly_made-up-key\nsecond-line'],
  ])('is not tried with a key that cannot be sent: %s', async (_name, key) => {
    const response = await connect(plane.address, key);
    expect([response.statusCode, response.json()]).toEqual([400, BAD_KEY]);
    expect(response.body + log).not.toContain('second-line');
    expect(plane.requests).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('says so when Plane does not accept the key, and keeps the earlier one', async () => {
    await connect();
    const before = await rows();
    const response = await connect(plane.address, 'plane_layerly_made-up-key-that-is-wrong');
    // The web app takes every 401 as "signed out".
    expect([response.statusCode, response.json()]).toEqual([400, BAD_KEY]);
    expect(await rows()).toEqual(before);
  });

  it.each([
    ['another body', { status: 200, body: { ok: true } }],
    ['no body', { status: 200 }],
    ['a workspace without an ID', { status: 200, body: { workspace: { slug: 'example' } } }],
    ['an ID that is no UUID', { status: 200, body: { workspace: { id: 'example' } } }],
    ['201', { status: 201, body: { workspace: { id: WORKSPACE_ID } } }],
    ['403', { status: 403, body: { error: 'not_allowed' } }],
    ['404', { status: 404, body: { error: 'not_found' } }],
    ['500', { status: 500, body: { error: 'broken' } }],
    ['a page', { status: 200, body: '<!doctype html><title>Some site</title>' }],
  ])('is not made with an address that answers %s', async (_name, answer) => {
    plane.answer = answer;
    const response = await connect();
    expect([response.statusCode, response.json()]).toEqual([502, NOT_PLANE]);
    expect(await rows()).toEqual([]);
  });

  it('is not made with an address where nothing answers', async () => {
    const gone = await fakePlane();
    await gone.close();
    const response = await connect(gone.address);
    expect([response.statusCode, response.json()]).toEqual([502, NOT_PLANE]);
  });

  it('gives up after 10 seconds without an answer', async () => {
    plane.answer = 'silent';
    const started = Date.now();
    const response = await connect();
    expect(Date.now() - started).toBeGreaterThan(9_500);
    expect([response.statusCode, response.json()]).toEqual([502, NOT_PLANE]);
  }, 20_000);

  it('can give up sooner in the call itself', async () => {
    plane.answer = 'silent';
    expect(await checkKey(plane.address, KEY, 100)).toEqual({ problem: 'not_plane' });
  });

  it('says that Plane is busy, whatever the body of the answer is', async () => {
    for (const answer of [BUSY, { status: 429, body: 'slow down' }]) {
      plane.answer = answer;
      const response = await connect();
      expect([response.statusCode, response.json()]).toEqual([
        429,
        { error: 'plane_busy', message: 'Plane is busy. Try again in a minute.' },
      ]);
    }
  });

  it('follows no redirect, so that the key goes to no other server', async () => {
    const other = await fakePlane();
    for (const status of [301, 302, 307, 308]) {
      plane.answer = { status, headers: { location: `${other.address}/api/v1/layerly/` } };
      expect((await connect()).json()).toEqual(NOT_PLANE);
    }
    expect(other.requests).toEqual([]);
    await other.close();
  });

  it('is for admins only', async () => {
    await connect();
    plane.requests.length = 0;
    for (const [cookie, status] of [
      ['', 401],
      [member, 403],
    ] as const)
      for (const method of ['GET', 'PUT', 'DELETE'] as const) {
        const payload = method === 'PUT' ? { address: plane.address, key: KEY } : undefined;
        const response = await ask(method, payload, cookie);
        expect(response.statusCode, method).toBe(status);
        expect(response.body).not.toContain(plane.address);
      }
    expect(plane.requests).toEqual([]);
    expect(await rows()).toHaveLength(1);
  });

  it('is removed by disconnect, also a second time', async () => {
    await connect();
    for (let count = 0; count < 2; count += 1) {
      const response = await ask('DELETE');
      expect([response.statusCode, response.json()]).toEqual([200, { state: 'off' }]);
      expect(await rows()).toEqual([]);
    }
  });

  it('cannot be made without the secret, and the text says why', async () => {
    await start('');
    expect(await seen()).toEqual({ state: 'unavailable' });
    const response = await connect();
    expect([response.statusCode, response.json()]).toEqual([
      409,
      {
        error: 'not_set_up',
        message: 'This server is not set up for Plane. Set PLUGIN_KEY_SECRET.',
      },
    ]);
    expect(plane.requests).toEqual([]);
    expect((await ask('DELETE')).json()).toEqual({ state: 'unavailable' });
  });

  it('is off with another secret than the one that encrypted the key', async () => {
    await connect();
    await start('f'.repeat(64));
    expect((await app.inject('/healthz')).statusCode).toBe(200);
    expect(await seen()).toEqual({ state: 'off' });
    expect((await connect()).json()).toMatchObject({ state: 'on' });
  });

  it.each([`{"key": "${KEY}"`, `{"address": "x", "key": ${KEY}}`, `${KEY}`])(
    'keeps the key out of the answer to a body that is not JSON: %s',
    async (payload) => {
      const response = await app.inject({
        method: 'PUT',
        url: PATH,
        headers: { cookie: admin, 'content-type': 'application/json' },
        payload,
      });
      answers += response.body;
      expect(response.statusCode).toBe(400);
    },
  );

  it.each([{}, { address: 1, key: KEY }, { address: 'http://127.0.0.1', key: [KEY] }])(
    'refuses a body without an address and a key: %o',
    async (payload) => {
      const response = await ask('PUT', payload);
      expect([response.statusCode, response.json().error]).toEqual([400, 'invalid_request']);
    },
  );
});
