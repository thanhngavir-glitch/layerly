import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type SqlClient } from '../db/index.js';
import { openTestDatabase } from './test-database.js';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('picture'),
]);
let app: DesignStudioApp;
let sql: SqlClient;
let owner = '';
let other = '';

type Request = { cookie?: string; payload?: Buffer | object; type?: string };
const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, request: Request = {}) =>
  app.inject({
    method,
    url,
    ...(request.payload ? { payload: request.payload } : {}),
    headers: {
      ...(request.cookie ? { cookie: request.cookie } : {}),
      ...(request.type ? { 'content-type': request.type } : {}),
    },
  });
const put = (id: string, payload: Buffer, cookie = owner) =>
  call('PUT', `/api/files/${id}/thumbnail`, { cookie, payload, type: 'image/png' });
const signup = async (email: string) => {
  // The email as the name, because no two sign-ups may have one name.
  const payload = { email, name: email, password: 'password-1' };
  const reply = await call('POST', '/api/auth/signup', { payload });
  return String(reply.headers['set-cookie']).split(';')[0]!;
};
const createFile = async () =>
  (await call('POST', '/api/files', { cookie: owner, payload: { name: 'Poster' } })).json()
    .id as string;

beforeAll(async () => {
  const database = await openTestDatabase('design_studio_thumbnails_test');
  sql = database.sql;
  await sql`TRUNCATE users, sessions, password_reset_tokens, files CASCADE`;
  const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-thumbnails-'));
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: database.url,
    DATA_DIR: dataDir,
  });
  app = await buildApp({ config, db: database.db });
  owner = await signup('owner@example.com');
  other = await signup('other@example.com');
});
afterAll(async () => {
  await app?.close();
  await closeDatabase(sql);
});

describe('file thumbnails', () => {
  it('stores the picture, serves it and marks the file in the list', async () => {
    const id = await createFile();
    expect((await call('GET', `/api/files/${id}/thumbnail`, { cookie: owner })).statusCode).toBe(404);
    expect((await call('GET', '/api/files', { cookie: owner })).json()[0].thumbnailAt).toBeUndefined();
    expect((await put(id, PNG)).statusCode).toBe(200);
    const picture = await call('GET', `/api/files/${id}/thumbnail`, { cookie: owner });
    expect(picture.headers['content-type']).toBe('image/png');
    expect(picture.rawPayload.equals(PNG)).toBe(true);
    const [file] = (await call('GET', '/api/files', { cookie: owner })).json();
    expect(file.thumbnailAt).toBeGreaterThan(Date.now() - 60_000);
  });
  it('takes a picture from anyone who can edit the file, but not from a stranger', async () => {
    const id = await createFile();
    expect((await put(id, PNG, other)).statusCode).toBe(200);
    expect((await put(id, PNG, '')).statusCode).toBe(401);
    expect((await call('GET', `/api/files/${id}/thumbnail`)).statusCode).toBe(401);
  });
  it('refuses anything that is not a PNG or is too large', async () => {
    const id = await createFile();
    expect((await put(id, Buffer.from('<svg onload="alert(1)">'))).statusCode).toBe(400);
    expect((await put(id, Buffer.concat([PNG, Buffer.alloc(3_000_000)]))).statusCode).toBe(413);
  });
  it('answers 404 for a file that does not exist and never leaves its folder', async () => {
    expect((await put(crypto.randomUUID(), PNG)).statusCode).toBe(404);
    expect((await put('..%2F..%2Fescape', PNG)).statusCode).toBe(404);
  });
  it('removes the picture together with the file', async () => {
    const id = await createFile();
    await put(id, PNG);
    await call('DELETE', `/api/files/${id}`, { cookie: owner });
    expect((await call('GET', `/api/files/${id}/thumbnail`, { cookie: owner })).statusCode).toBe(404);
  });
});
