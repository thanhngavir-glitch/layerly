import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, utimesSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type SqlClient } from '../db/index.js';
import { BlobStore, imageKinds, registerBlobRoutes, type BlobKind } from '../modules/blobs/index.js';
import { LocalStorage } from '../storage/index.js';
import { openTestDatabase } from './test-database.js';

const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const HEADS = {
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  'image/gif': Buffer.from('GIF89a'),
  'image/webp': Buffer.from('RIFF\0\0\0\0WEBPVP8 '),
};
const picture = (size = 200, head = HEADS['image/png']) =>
  Buffer.concat([head, randomBytes(size - head.length)]);

const PART = 1000;
const LIMIT = 5000;
const archive: BlobKind = {
  type: 'application/x-archive',
  maxBytes: LIMIT * 2,
  inline: false,
  matches: (head) => head.toString('latin1', 0, 4) === 'ARCH',
};
let dataDir = '';
let store: BlobStore;
let server: FastifyInstance;

type Options = { payload?: Buffer | object; user?: string; headers?: Record<string, string> };
type Method = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE';
const call = (method: Method, url: string, { payload, user = 'ann', headers }: Options = {}) =>
  server.inject({
    method,
    url: `/api/blobs${url}`,
    ...(payload ? { payload } : {}),
    headers: {
      'x-user': user,
      ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}),
      ...headers,
    },
  });
const stored = () => (existsSync(join(dataDir, 'blobs')) ? readdirSync(join(dataDir, 'blobs')) : []);
const leftovers = () => readdirSync(join(dataDir, 'derived', 'uploads'));
const start = async (content: Buffer, user?: string) =>
  (await call('POST', '/uploads', { payload: { size: content.length, sha256: sha256(content) }, user }))
    .json() as { id: string; partSize: number; parts: number[]; blob?: object };
const sendPart = (id: string, content: Buffer, part: number, user?: string) =>
  call('PUT', `/uploads/${id}/parts/${part}`, {
    payload: content.subarray(part * PART, (part + 1) * PART),
    user,
  });

beforeEach(async () => {
  await server?.close();
  dataDir = mkdtempSync(join(tmpdir(), 'design-studio-blobs-'));
  const storage = new LocalStorage(dataDir);
  store = new BlobStore({ storage, dataDir, kinds: [...imageKinds(LIMIT), archive], partSize: PART });
  server = Fastify();
  await registerBlobRoutes(server, {
    storage,
    store,
    requireUser: async (request, reply) => {
      const id = request.headers['x-user'];
      if (typeof id === 'string' && id) return { id };
      await reply.code(401).send({ error: 'unauthorized' });
      return undefined;
    },
  });
});
afterAll(() => server.close());

describe('files sent in one request', () => {
  it('stores each kind of picture under its hash and gives it back unchanged', async () => {
    for (const [type, head] of Object.entries(HEADS)) {
      const content = picture(300, head);
      const reply = await call('POST', '', { payload: content });
      expect(reply.statusCode).toBe(201);
      expect(reply.json()).toEqual({ hash: sha256(content), size: 300, type });
      const read = await call('GET', `/${sha256(content)}`);
      expect(read.rawPayload.equals(content)).toBe(true);
      expect(read.headers).toMatchObject({
        'content-type': type,
        'content-disposition': 'inline',
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, max-age=31536000, immutable',
      });
      expect(read.headers['content-security-policy']).toContain('sandbox');
    }
  });
  it('keeps one copy of a file that is uploaded twice, also at the same time', async () => {
    const content = picture();
    const replies = await Promise.all([1, 2, 3].map(() => call('POST', '', { payload: content })));
    expect(replies.map((reply) => reply.statusCode)).toEqual([201, 201, 201]);
    expect(stored()).toEqual([sha256(content)]);
    expect(leftovers()).toEqual([]);
  });
  it('goes by the content and refuses pages, drawings with scripts and empty files', async () => {
    const texts = ['<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', '<!doctype html>', ''];
    for (const text of texts) {
      const reply = await call('POST', '', {
        payload: Buffer.from(text),
        headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'picture.png' },
      });
      expect(reply.statusCode).toBe(415);
      expect(reply.json().error).toBe('unsupported_type');
    }
    const typed = await call('POST', '', { payload: picture(), headers: { 'content-type': 'image/png' } });
    expect(typed.statusCode).toBe(415);
    expect(stored()).toEqual([]);
  });
  it('refuses files above the limit of their kind and leaves nothing behind', async () => {
    const reply = await call('POST', '', { payload: picture(LIMIT + 1) });
    expect(reply.statusCode).toBe(413);
    expect(reply.json().error).toBe('too_large');
    const other = await call('POST', '', { payload: picture(LIMIT + 1, Buffer.from('ARCH')) });
    expect(other.statusCode).toBe(201);
    expect(stored()).toHaveLength(1);
    expect(leftovers()).toEqual([]);
  });
  it('notices when the content is not what the sender announced', async () => {
    const headers = { 'x-blob-sha256': sha256(picture()) };
    const reply = await call('POST', '', { payload: picture(), headers });
    expect(reply.statusCode).toBe(422);
    expect(stored()).toEqual([]);
  });
  it('offers kinds that are not pictures as a download only', async () => {
    const content = picture(100, Buffer.from('ARCH'));
    await call('POST', '', { payload: content });
    const read = await call('GET', `/${sha256(content)}`);
    expect(read.headers['content-disposition']).toBe('attachment');
  });
  it('answers whether a file exists and whether a cached copy is current', async () => {
    const content = picture();
    await call('POST', '', { payload: content });
    const path = `/${sha256(content)}`;
    const head = await call('HEAD', path);
    expect(head.statusCode).toBe(200);
    expect(head.headers['content-length']).toBe('200');
    expect(head.rawPayload).toHaveLength(0);
    const cached = await call('GET', path, { headers: { 'if-none-match': String(head.headers.etag) } });
    expect(cached.statusCode).toBe(304);
    for (const unknown of [`/${'0'.repeat(64)}`, '/..%2F..%2Fpackage.json', '/nothing'])
      expect((await call('GET', unknown)).statusCode).toBe(404);
  });
});

describe('files sent in parts', () => {
  it('joins parts that arrive in any order, more than once and at the same time', async () => {
    const content = picture(3500);
    const { id, partSize } = await start(content);
    expect(partSize).toBe(PART);
    await Promise.all([3, 0, 2, 0].map((part) => sendPart(id, content, part)));
    const early = await call('POST', `/uploads/${id}/complete`);
    expect(early.statusCode).toBe(409);
    expect((await call('GET', `/uploads/${id}`)).json().parts).toEqual([0, 2, 3]);
    await sendPart(id, content, 1);
    const done = await Promise.all([1, 2].map(() => call('POST', `/uploads/${id}/complete`)));
    expect(done.map((reply) => reply.statusCode)).toEqual([201, 201]);
    expect(done[0]!.json()).toEqual({ hash: sha256(content), size: 3500, type: 'image/png' });
    expect((await call('GET', `/${sha256(content)}`)).rawPayload.equals(content)).toBe(true);
    expect(leftovers()).toEqual([]);
  });
  it('continues an interrupted upload and skips a file that is already there', async () => {
    const content = picture(2500);
    const first = await start(content);
    await sendPart(first.id, content, 0);
    const again = await start(content);
    expect(again).toMatchObject({ id: first.id, parts: [0] });
    await sendPart(first.id, content, 1);
    await sendPart(first.id, content, 2);
    await call('POST', `/uploads/${first.id}/complete`);
    expect((await start(content, 'bob')).blob).toMatchObject({ hash: sha256(content), size: 2500 });
  });
  it('drops the parts when they do not add up to the announced file', async () => {
    const content = picture(1500);
    const { id } = (
      await call('POST', '/uploads', { payload: { size: 1500, sha256: sha256(picture()) } })
    ).json();
    await sendPart(id, content, 0);
    await sendPart(id, content, 1);
    const reply = await call('POST', `/uploads/${id}/complete`);
    expect(reply.statusCode).toBe(422);
    expect(stored()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });
  it('checks size, kind and length before the whole file was sent', async () => {
    const hash = sha256(picture());
    const announce = (size: unknown, value: unknown = hash) =>
      call('POST', '/uploads', { payload: { size, sha256: value } });
    expect((await announce(LIMIT * 2 + 1)).statusCode).toBe(413);
    for (const size of [0, -1, 1.5, '10', null]) expect((await announce(size)).statusCode).toBe(400);
    expect((await announce(10, '../../x')).statusCode).toBe(400);

    const page = Buffer.concat([Buffer.from('<html>'), randomBytes(1994)]);
    expect((await sendPart((await start(page)).id, page, 0)).statusCode).toBe(415);
    const large = picture(LIMIT + 500);
    expect((await sendPart((await start(large)).id, large, 0)).statusCode).toBe(413);
    const short = picture(1500);
    const { id } = await start(short);
    expect((await call('PUT', `/uploads/${id}/parts/0`, { payload: short.subarray(0, 10) })).statusCode).toBe(400);
    expect((await call('PUT', `/uploads/${id}/parts/0`, { payload: short })).statusCode).toBe(400);
    expect((await call('PUT', `/uploads/${id}/parts/2`, { payload: short })).statusCode).toBe(400);
  });
  it('hides an upload from everyone else and can be cancelled', async () => {
    const content = picture(1500);
    const { id } = await start(content);
    expect((await call('GET', `/uploads/${id}`, { user: 'bob' })).statusCode).toBe(404);
    expect((await sendPart(id, content, 0, 'bob')).statusCode).toBe(404);
    expect((await call('DELETE', `/uploads/${id}`, { user: 'bob' })).statusCode).toBe(404);
    expect((await call('DELETE', `/uploads/${id}`)).statusCode).toBe(200);
    expect(leftovers()).toEqual([]);
  });
  it('limits how many uploads one person can leave unfinished', async () => {
    for (let count = 0; count < 20; count += 1) await start(picture(1500));
    const payload = { size: 1500, sha256: sha256(picture(1500)) };
    expect((await call('POST', '/uploads', { payload })).statusCode).toBe(429);
    expect((await call('POST', '/uploads', { payload, user: 'bob' })).statusCode).toBe(201);
  });
  it('removes uploads that nobody continued', async () => {
    const content = picture(1500);
    const old = await start(content);
    const recent = await start(picture(1500));
    const past = new Date(Date.now() - 25 * 3_600_000);
    utimesSync(join(dataDir, 'derived', 'uploads', old.id, 'upload.json'), past, past);
    expect(await store.removeExpired()).toBe(1);
    expect(leftovers()).toEqual([recent.id]);
    // Sending a part counts as continuing.
    utimesSync(join(dataDir, 'derived', 'uploads', recent.id, 'upload.json'), past, past);
    await call('PUT', `/uploads/${recent.id}/parts/1`, { payload: randomBytes(500) });
    expect(await store.removeExpired()).toBe(0);
  });
});

describe('who may use files', () => {
  it('refuses everything without a session', async () => {
    const hash = sha256(picture());
    const id = crypto.randomUUID();
    const requests: [Method, string][] = [
      ['POST', ''],
      ['GET', `/${hash}`],
      ['HEAD', `/${hash}`],
      ['POST', '/uploads'],
      ['GET', `/uploads/${id}`],
      ['PUT', `/uploads/${id}/parts/0`],
      ['POST', `/uploads/${id}/complete`],
      ['DELETE', `/uploads/${id}`],
    ];
    for (const [method, url] of requests) {
      const payload = method === 'PUT' || url === '' ? picture() : undefined;
      expect((await call(method, url, { user: '', payload })).statusCode, `${method} ${url}`).toBe(401);
    }
  });
});

describe('over a real connection', () => {
  it('explains a refusal while the client is still sending', async () => {
    await server.listen({ port: 0, host: '127.0.0.1' });
    const { port } = server.server.address() as AddressInfo;
    const answer = await new Promise<{ status?: number; body: string }>((resolve, reject) => {
      const outgoing = httpRequest(
        {
          port,
          host: '127.0.0.1',
          method: 'POST',
          path: '/api/blobs',
          headers: { 'x-user': 'ann', 'content-type': 'application/octet-stream' },
        },
        (reply) => {
          let body = '';
          reply.on('data', (chunk) => (body += chunk));
          reply.on('end', () => resolve({ status: reply.statusCode, body }));
        },
      );
      outgoing.on('error', reject);
      outgoing.write(Buffer.from('<html>'));
      for (let count = 0; count < 40; count += 1) outgoing.write(randomBytes(64 * 1024));
      outgoing.end();
    });
    expect(answer.status).toBe(415);
    expect(JSON.parse(answer.body).error).toBe('unsupported_type');
  });
});

describe('inside the app', () => {
  let app: DesignStudioApp;
  let sql: SqlClient;
  beforeAll(async () => {
    const database = await openTestDatabase('design_studio_blobs_test');
    sql = database.sql;
    const config = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: database.url,
      DATA_DIR: mkdtempSync(join(tmpdir(), 'design-studio-blobs-app-')),
      MAX_IMAGE_MB: '1',
    });
    app = await buildApp({ config, db: database.db });
  });
  afterAll(async () => {
    await app.close();
    await closeDatabase(sql);
  });
  it('needs an account and follows the configured limit', async () => {
    const send = (size: number, cookie = '') =>
      app.inject({
        method: 'POST',
        url: '/api/blobs',
        payload: picture(size),
        headers: { 'content-type': 'application/octet-stream', cookie },
      });
    expect((await send(100)).statusCode).toBe(401);
    const account = { email: 'ann@example.com', name: 'Ann', password: 'password-1' };
    const signup = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: account });
    const cookie = String(signup.headers['set-cookie']).split(';')[0]!;
    expect((await send(3 * 512 * 1024, cookie)).statusCode).toBe(413);
    const saved = await send(900 * 1024, cookie);
    expect(saved.statusCode).toBe(201);
    const url = `/api/blobs/${saved.json().hash}`;
    expect((await app.inject({ url, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/config' })).json().maxImageBytes).toBe(1024 * 1024);
  });
});
