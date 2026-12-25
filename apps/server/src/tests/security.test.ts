import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { openTestDatabase, SERVER_URL } from './test-database.js';

let db: Database;
let sql: SqlClient;
let app: DesignStudioApp;
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-security-'));
const staticDir = join(dataDir, 'web');

async function start(settings: Record<string, string> = {}): Promise<void> {
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: SERVER_URL,
    DATA_DIR: dataDir,
    ...settings,
  });
  app = await buildApp({ config, db, staticDir });
}
beforeAll(async () => {
  mkdirSync(staticDir, { recursive: true });
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>App</title>');
  ({ db, sql } = await openTestDatabase('design_studio_security_test'));
});
afterEach(() => app.close());
afterAll(() => closeDatabase(sql));

const LAN = 'https://192.168.1.20:4422';
const PUBLIC = 'https://design.example.com';
const post = (origin?: string, host = 'localhost') =>
  app.inject({
    method: 'POST',
    url: '/api/auth/logout',
    headers: { host, ...(origin ? { origin } : {}) },
  });

describe('requests from other sites', () => {
  it('lets only the configured addresses change data', async () => {
    await start({ APP_ORIGIN: LAN, PUBLIC_ORIGIN: `${PUBLIC}, https://second.example.com` });
    for (const origin of [LAN, PUBLIC, 'https://second.example.com', undefined])
      expect((await post(origin)).statusCode, String(origin)).toBe(200);
    const others = ['https://evil.example.com', 'http://192.168.1.20:4422', 'null', `${PUBLIC}.evil.com`];
    for (const origin of others) expect((await post(origin)).statusCode, origin).toBe(403);
    const read = await app.inject({ url: '/api/config', headers: { origin: 'https://evil.example.com' } });
    expect(read.statusCode).toBe(200);
    expect(read.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('compares with the address of the request when none is configured', async () => {
    await start();
    expect((await post('https://localhost:4322', 'localhost:4322')).statusCode).toBe(200);
    expect((await post('https://evil.example.com', 'localhost:4322')).statusCode).toBe(403);
  });
  it('applies the same addresses to the realtime connection', async () => {
    await start({ APP_ORIGIN: LAN, PUBLIC_ORIGIN: PUBLIC });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const outcome = (origin?: string) =>
      new Promise<string>((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`, { origin });
        socket.on('open', () => socket.send(JSON.stringify({ type: 'ping' })));
        socket.on('close', (_code, reason) => resolve(reason.toString()));
      });
    // An allowed page gets one step further and is asked to join a file.
    for (const origin of [LAN, PUBLIC]) expect(await outcome(origin)).toBe('join required');
    for (const origin of ['https://evil.example.com', undefined])
      expect(await outcome(origin)).toBe('origin not allowed');
  });
  it('refuses addresses that are not origins', () => {
    for (const value of ['design.example.com', 'https://a.example.com/path', 'javascript:alert(1)'])
      expect(() => loadConfig({ DATABASE_URL: SERVER_URL, PUBLIC_ORIGIN: value })).toThrow(
        /^PUBLIC_ORIGIN: (?!.*(a\.example|alert))/,
      );
  });
});

describe('headers', () => {
  it('protects pages, answers and errors', async () => {
    await start();
    for (const url of ['/', '/editor/some-file', '/api/config', '/api/files', '/healthz']) {
      const { headers } = await app.inject({ url });
      expect(headers['x-content-type-options'], url).toBe('nosniff');
      expect(headers['x-frame-options'], url).toBe('DENY');
      const policy = String(headers['content-security-policy']);
      expect(policy, url).toContain("frame-ancestors 'none'");
      expect(policy, url).toContain("script-src 'self' 'wasm-unsafe-eval';");
      expect(policy, url).not.toContain("'unsafe-eval'");
    }
  });
});
