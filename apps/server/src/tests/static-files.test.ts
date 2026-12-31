import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { openTestDatabase, SERVER_URL } from './test-database.js';

const OUTSIDE = 'a file next to the web folder';
let db: Database;
let sql: SqlClient;
let app: DesignStudioApp;
let origin = '';
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-static-'));
const staticDir = join(dataDir, 'web');

beforeAll(async () => {
  mkdirSync(join(staticDir, 'assets'), { recursive: true });
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>App</title>');
  writeFileSync(join(staticDir, 'assets/app.js'), 'export {};\n');
  writeFileSync(join(dataDir, 'outside.txt'), OUTSIDE);
  ({ db, sql } = await openTestDatabase('design_studio_static_test'));
  const config = loadConfig({ NODE_ENV: 'development', DATABASE_URL: SERVER_URL, DATA_DIR: dataDir });
  app = await buildApp({ config, db, staticDir });
  await app.listen({ port: 0, host: '127.0.0.1' });
  origin = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await app?.close();
  await closeDatabase(sql);
  rmSync(dataDir, { recursive: true, force: true });
});

const ask = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${origin}${path}`, { headers, signal: AbortSignal.timeout(2000) });

describe('files of the web app', () => {
  it.each([
    '/..%2foutside.txt',
    '/assets/%2e%2e%2f%2e%2e%2foutside.txt',
    '/a%00b',
    '/assets/app.js%00',
  ])('answer %s without a file from outside of their folder', async (path) => {
    const response = await ask(path);
    expect(response.status).toBeLessThan(500);
    expect(await response.text()).not.toContain(OUTSIDE);
  });

  // The address of a page of the app is answered with the start page, which takes another way.
  it.each(['/', '/assets/app.js', '/editor/abc'])('answer a range past the end of %s', async (path) => {
    expect((await ask(path, { range: 'bytes=1000-' })).status).toBe(416);
  });
});
