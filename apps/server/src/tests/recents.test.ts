import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePsd } from '@design-studio/psd-io/samples';
import { drizzle } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type SqlClient } from '../db/index.js';
import * as schema from '../db/schema.js';
import { roleFor } from '../modules/permissions/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { MOST_REMEMBERED } from '../modules/recents/service.js';
import { emptyTables, openTestDatabase } from './test-database.js';

type Method = 'GET' | 'POST' | 'DELETE';
type Recent = {
  kind: 'file' | 'psd';
  id: string;
  name: string;
  openedAt: string;
  maker: { id: string; name: string } | null;
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
let app: DesignStudioApp;
let sql: SqlClient;
let dataDir = '';
let ann = '';
let ben = '';
let folder = '';
/** Folders of the library that nobody may look into. */
const closedFolders = new Set<string>();
/** What the app asked the database. */
let queries: string[] = [];

const call = (method: Method, path: string, cookie = ann, payload?: object) =>
  app.inject({ method, url: `/api${path}`, headers: { cookie }, ...(payload && { payload }) });
const enter = async (way: 'signup' | 'login', name: string) => {
  const payload = { email: `${name}@example.com`, name, password: 'password-1' };
  const reply = await call('POST', `/auth/${way}`, '', payload);
  return String(reply.headers['set-cookie']).split(';')[0]!;
};
const makeFile = async (name: string, cookie = ann) =>
  (await call('POST', '/files', cookie, { name })).json<{ id: string }>().id;
let seed = 0;
const addPsd = async (name: string) => {
  seed += 1;
  const layer = { name: 'Only', left: 0, top: 0, right: 8, bottom: 8 };
  const content = makePsd(8, 8, [{ ...layer, paint: [seed, 1, 2, 255] }]);
  const stored = await app.inject({
    method: 'POST',
    url: '/api/blobs',
    headers: { cookie: ann, 'content-type': 'application/octet-stream' },
    payload: Buffer.from(content),
  });
  const { hash } = stored.json<{ hash: string }>();
  const added = await call('POST', `/projects/${folder}/psds`, ann, { name, hash });
  return added.json<{ id: string }>().id;
};
const open = async (kind: 'files' | 'psds', id: string, cookie = ben) =>
  (await call('POST', `/${kind}/${id}/opened`, cookie)).statusCode;
const recents = async (cookie = ben) => (await call('GET', '/recents', cookie)).json<Recent[]>();
const names = async (cookie = ben) => (await recents(cookie)).map(({ name }) => name);

beforeAll(async () => {
  const database = await openTestDatabase('design_studio_recents_test');
  sql = database.sql;
  dataDir = mkdtempSync(join(tmpdir(), 'design-studio-recents-'));
  app = await buildApp({
    config: loadConfig({ NODE_ENV: 'development', DATABASE_URL: database.url, DATA_DIR: dataDir }),
    db: drizzle(sql, { schema, logger: { logQuery: (query) => void queries.push(query) } }),
    roleFor: (user, project) => (closedFolders.has(project.id) ? null : roleFor(user, project)),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  ann = await enter('signup', 'ann');
  ben = await enter('signup', 'ben');
});
beforeEach(async () => {
  closedFolders.clear();
  await emptyTables(sql, 'opened_files', 'projects');
  folder = (await call('POST', '/projects', ann, { name: 'Popups' })).json<{ id: string }>().id;
});
afterAll(async () => {
  await app?.close();
  await closeDatabase(sql);
  rmSync(dataDir, { recursive: true, force: true });
});

describe('files that somebody opened', () => {
  it('are remembered for the account, own ones and those of others, the last one first', async () => {
    const poster = await makeFile('Poster');
    const popup = await addPsd('popup.psd');
    const own = await makeFile('Sketch', ben);
    expect(await recents()).toEqual([]);
    expect(await open('files', poster)).toBe(200);
    expect(await open('psds', popup)).toBe(200);
    expect(await open('files', own)).toBe(200);
    expect(await names()).toEqual(['Sketch', 'popup.psd', 'Poster']);

    await open('files', poster);
    const list = await recents();
    expect(list.map(({ name }) => name)).toEqual(['Poster', 'Sketch', 'popup.psd']);
    expect(list[0]).toMatchObject({ kind: 'file', id: poster, maker: { name: 'ann' } });
    expect(list[2]).toMatchObject({ kind: 'psd', id: popup, maker: { name: 'ann' } });
    expect(Date.now() - Date.parse(list[0]!.openedAt)).toBeLessThan(60_000);
    expect(JSON.stringify(list)).not.toContain('@example.com');

    // They belong to the person, not to the browser, and to nobody else.
    await call('POST', '/auth/logout', ben);
    ben = await enter('login', 'ben');
    expect(await names()).toEqual(['Poster', 'Sketch', 'popup.psd']);
    expect(await names(ann)).toEqual([]);
  });

  it('are only those that a person opened, not those that a page read by itself', async () => {
    const poster = await makeFile('Poster');
    const popup = await addPsd('popup.psd');
    const picture = await app.inject({
      method: 'PUT',
      url: `/api/files/${poster}/thumbnail`,
      headers: { cookie: ben, 'content-type': 'image/png' },
      payload: PNG,
    });
    expect(picture.statusCode).toBe(200);
    for (const path of [
      ...['', '/thumbnail', '/comments', '/psd'].map((part) => `/files/${poster}${part}`),
      ...['', '/versions', '/comments', '/original'].map((part) => `/psds/${popup}${part}`),
      `/projects/${folder}/psds`,
    ])
      expect((await call('GET', path, ben)).statusCode, path).toBe(200);
    const { port } = app.server.address() as AddressInfo;
    await new Promise<void>((resolve, reject) => {
      const headers = { cookie: ben };
      const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`, { headers });
      const join = { type: 'join', fileId: poster, version: '', appVersion: '0.1.0' };
      socket.on('open', () => socket.send(JSON.stringify(join)));
      socket.on('message', () => socket.close());
      socket.on('close', () => resolve());
      socket.on('error', reject);
    });
    expect(await names()).toEqual([]);
    await open('files', poster);
    await open('psds', popup);
    expect(await names()).toEqual(['popup.psd', 'Poster']);
  });

  it('can be removed from the list by each person, until they are opened again', async () => {
    const poster = await makeFile('Poster');
    const popup = await addPsd('popup.psd');
    for (const person of [ann, ben]) {
      await open('files', poster, person);
      await open('psds', popup, person);
    }
    expect((await call('DELETE', `/recents/files/${poster}`, ben)).statusCode).toBe(200);
    expect(await names()).toEqual(['popup.psd']);
    expect((await call('DELETE', `/recents/psds/${popup}`, ben)).statusCode).toBe(200);
    expect(await names()).toEqual([]);
    expect(await names(ann)).toEqual(['popup.psd', 'Poster']);
    expect((await call('GET', `/files/${poster}`, ben)).statusCode).toBe(200);
    await open('files', poster);
    expect(await names()).toEqual(['Poster']);
    expect((await call('DELETE', '/recents/files/unknown', ben)).statusCode).toBe(404);
  });

  it('leave the list when they are deleted and come back when they are restored', async () => {
    const poster = await makeFile('Poster');
    const popup = await addPsd('popup.psd');
    await open('files', poster);
    await open('psds', popup);
    await call('DELETE', `/psds/${popup}`);
    expect(await names()).toEqual(['Poster']);
    await call('POST', `/psds/${popup}/restore`);
    expect(await names()).toEqual(['popup.psd', 'Poster']);
    await call('DELETE', `/projects/${folder}`);
    expect(await names()).toEqual(['Poster']);
    await call('POST', `/projects/${folder}/restore`);
    expect(await names()).toEqual(['popup.psd', 'Poster']);
    await call('DELETE', `/files/${poster}`);
    expect(await names()).toEqual(['popup.psd']);
  });

  it('are only those that this person can open', async () => {
    const popup = await addPsd('popup.psd');
    await open('psds', popup);
    closedFolders.add(folder);
    expect(await names()).toEqual([]);
    closedFolders.clear();
    expect(await names()).toEqual(['popup.psd']);

    await call('DELETE', `/recents/psds/${popup}`, ben);
    closedFolders.add(folder);
    expect(await open('psds', popup)).toBe(404);
    closedFolders.clear();
    expect(await names()).toEqual([]);
    await call('DELETE', `/psds/${popup}`);
    for (const id of [popup, randomUUID(), 'unknown']) expect(await open('psds', id)).toBe(404);
    for (const id of [randomUUID(), 'unknown']) expect(await open('files', id)).toBe(404);
  });

  it('are PSDs by the same rule as on their own page', async () => {
    const popup = await addPsd('popup.psd');
    await open('psds', popup);
    const rule = vi.spyOn(PsdLibrary.prototype, 'getAll').mockResolvedValue([]);
    try {
      expect(await names()).toEqual([]);
      expect((await call('GET', `/psds/${popup}`, ben)).statusCode).toBe(404);
    } finally {
      rule.mockRestore();
    }
    expect(await names()).toEqual(['popup.psd']);
  });

  it('are limited in number, and many take no more queries than one', async () => {
    const popup = await addPsd('popup.psd');
    const poster = await makeFile('Poster');
    await open('psds', popup);
    await open('files', poster);
    const count = async () => {
      queries = [];
      await names();
      return queries.length;
    };
    const few = await count();
    expect(few).toBeGreaterThan(1);

    const insert = sql`INSERT INTO files (name, owner_id)
      SELECT 'File ' || n, users.id FROM generate_series(1, ${MOST_REMEMBERED + 20}) n, users WHERE users.name = 'ann'`;
    await insert;
    await sql`INSERT INTO opened_files (user_id, file_id, opened_at)
      SELECT users.id, files.id, now() - interval '1 minute' * substr(files.name, 6)::int
      FROM files, users WHERE files.name LIKE 'File %' AND users.name = 'ben'`;
    await open('files', poster);
    const [kept] = await sql`SELECT count(*)::int AS entries FROM opened_files`;
    expect(kept!.entries).toBe(MOST_REMEMBERED);
    const listed = await names();
    expect(listed).toHaveLength(MOST_REMEMBERED);
    expect(listed.slice(0, 4)).toEqual(['Poster', 'popup.psd', 'File 1', 'File 2']);
    expect(await count()).toBe(few);
  });
});
