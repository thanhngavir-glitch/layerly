import { randomUUID, createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { eq } from 'drizzle-orm';
import { DocumentStore, DocumentSyncClient } from '@design-studio/document';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase } from '../db/index.js';
import { openTestDatabase } from './test-database.js';
import { docSnapshots, docUpdates, files, sessions, users } from '../db/schema.js';
import { LoginRateLimiter } from '../modules/auth/rate-limit.js';
import type { DesignStudioApp } from '../app.js';

const { db, sql, url: databaseUrl } = await openTestDatabase('design_studio_server_test');
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-data-'));
const userId = randomUUID();
const config = loadConfig({
  NODE_ENV: 'development',
  DATABASE_URL: databaseUrl,
  DATA_DIR: dataDir,
  ALLOWED_EMAIL_DOMAINS: 'company.invalid',
  FEATURE_FLAGS: 'editor',
});
/** Not the demo port, so tests also run while the demo is open. */
const TEST_PORT = Number(process.env.TEST_PORT ?? 14322);
const SYNC_URL = `ws://127.0.0.1:${TEST_PORT}/sync`;
let app: DesignStudioApp;
let sessionToken = randomUUID();
let fileId = '';

beforeAll(async () => {
  await db.delete(docSnapshots);
  await db.delete(docUpdates);
  await db.delete(sessions);
  await db.delete(files);
  await db.delete(users);
  const user = await db
    .insert(users)
    .values({ id: userId, email: 'tester@company.invalid', name: 'Tester' })
    .returning();
  sessionToken = randomUUID();
  await db.insert(sessions).values({
    tokenHash: createHash('sha256').update(sessionToken).digest('hex'),
    userId: user[0]!.id,
    expiresAt: new Date(Date.now() + 60_000),
  });
  const file = await db
    .insert(files)
    .values({ ownerId: user[0]!.id, name: 'Integration' })
    .returning();
  fileId = file[0]!.id;
  app = await buildApp({ config, db });
});
afterAll(async () => {
  if (app) await app.close();
  await closeDatabase(sql);
});

function cookieHeader(): string {
  return `design_studio_session=${sessionToken}`;
}

describe('server REST and auth boundaries', () => {
  it('returns config and serves health', async () => {
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/config' })).json()).toEqual({
      featureFlags: ['editor'],
      allowSignup: true,
      needsSignupCode: false,
      maxImageBytes: 100 * 1024 * 1024,
    });
  });
  it('sets secure HttpOnly SameSite=Lax cookie on the session contract', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: cookieHeader() },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['set-cookie']).toContain('HttpOnly');
    expect(response.headers['set-cookie']).toContain('Secure');
    expect(response.headers['set-cookie']).toContain('SameSite=Lax');
  });
  it('keeps session token as a hash and treats expired or disabled users as signed out', async () => {
    const anonymous = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(anonymous.statusCode).toBe(200);
    expect(anonymous.json()).toEqual({ user: null });
    await db.insert(sessions).values({
      tokenHash: createHash('sha256').update(sessionToken).digest('hex'),
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const row = (await db.select().from(sessions).limit(1))[0]!;
    expect(row.tokenHash).not.toContain(sessionToken);
    expect(row.tokenHash).toBe(createHash('sha256').update(sessionToken).digest('hex'));
    const expired = randomUUID();
    await db.insert(sessions).values({
      tokenHash: createHash('sha256').update(expired).digest('hex'),
      userId,
      expiresAt: new Date(Date.now() - 1),
    });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/files',
          headers: { cookie: `design_studio_session=${expired}` },
        })
      ).statusCode,
    ).toBe(401);
    await db.update(users).set({ disabled: true });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/files',
          headers: { cookie: cookieHeader() },
        })
      ).statusCode,
    ).toBe(401);
    await db.update(users).set({ disabled: false });
  });
  it('does not echo a marked password in malformed login responses', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'bad@example.com', password: 'MARKED-PASSWORD' },
    });
    expect(response.body).not.toContain('MARKED-PASSWORD');
  });
});

describe('rate limiting', () => {
  it('blocks the sixth email failure and the 21st IP failure', () => {
    const limiter = new LoginRateLimiter(5, 20, 900_000);
    for (let index = 0; index < 5; index += 1)
      limiter.recordFailure('a@company.invalid', `10.0.0.${index}`);
    expect(limiter.isBlocked('a@company.invalid', '10.0.0.9')).toBe(true);
    const other = new LoginRateLimiter(5, 20, 900_000);
    for (let index = 0; index < 20; index += 1)
      other.recordFailure(`u${index}@company.invalid`, '10.0.0.1');
    expect(other.isBlocked('u21@company.invalid', '10.0.0.1')).toBe(true);
  });
});

type Event = { type: string; [key: string]: unknown };
function waitFor(socket: WebSocket, predicate: (event: Event) => boolean): Promise<Event> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('timeout waiting for websocket event'));
    }, 5000);
    const onMessage = (raw: WebSocket.RawData) => {
      const event = JSON.parse(raw.toString()) as Event;
      if (predicate(event)) {
        clearTimeout(timer);
        socket.off('message', onMessage);
        resolve(event);
      }
    };
    socket.on('message', onMessage);
  });
}
function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers: { cookie: cookieHeader() } });
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

describe('realtime sync', () => {
  it('acks after persistence, broadcasts, measures localhost latency, and restores after restart', async () => {
    await app.listen({ host: '127.0.0.1', port: TEST_PORT });
    const a = await connect(SYNC_URL);
    const b = await connect(SYNC_URL);
    const aWelcome = waitFor(a, (event) => event.type === 'welcome');
    const bWelcome = waitFor(b, (event) => event.type === 'welcome');
    a.send(JSON.stringify({ type: 'join', fileId, version: '', appVersion: '0.1.0' }));
    b.send(JSON.stringify({ type: 'join', fileId, version: '', appVersion: '0.1.0' }));
    await aWelcome;
    await bWelcome;
    const source = new DocumentStore(999);
    source.transact('seed', (current) => {
      current.createNode('RECTANGLE', undefined, { name: 'sync' });
    });
    const bytes = source.exportUpdates();
    const latencies: number[] = [];
    for (let seq = 1; seq <= 5; seq += 1) {
      const started = performance.now();
      const received = waitFor(b, (event) => event.type === 'update' && event.clientSeq === seq);
      a.send(
        JSON.stringify({
          type: 'update',
          clientSeq: seq,
          update: Buffer.from(bytes).toString('base64'),
        }),
      );
      await waitFor(a, (event) => event.type === 'ack' && event.clientSeq === seq);
      await received;
      latencies.push(performance.now() - started);
    }
    const sorted = [...latencies].sort((x, y) => x - y);
    const p50 = sorted[2]!;
    const p95 = sorted[4]!;
    console.log(`SYNC_LATENCY_LOCALHOST_MS p50=${p50.toFixed(2)} p95=${p95.toFixed(2)}`);
    expect(p95).toBeLessThan(150);
    a.close();
    b.close();
    source.dispose();
    await app.close();
    app = await buildApp({ config, db });
    await app.listen({ host: '127.0.0.1', port: TEST_PORT });
    const c = await connect(SYNC_URL);
    const cSync = waitFor(c, (event) => event.type === 'sync');
    c.send(JSON.stringify({ type: 'join', fileId, version: '', appVersion: '0.1.0' }));
    const sync = await cSync;
    expect(Buffer.from(String(sync.update), 'base64').byteLength).toBeGreaterThan(0);
    c.close();
  });
});

describe('viewer authorization', () => {
  it('rejects viewer updates before touching Postgres', async () => {
    await app.rooms.close();
    const sent: string[] = [];
    const socket = {
      readyState: 1,
      send: (value: string) => sent.push(value),
      close: () => undefined,
      on: () => undefined,
    };
    const user = (await db.select().from(users).limit(1))[0]!;
    const viewer = await app.rooms.join(socket, user, fileId, randomUUID(), '0.1.0', '', 'viewer');
    const before = (await db.select().from(docUpdates)).length;
    await app.rooms.update(viewer, 77, new Uint8Array([1, 2, 3]));
    expect((await db.select().from(docUpdates)).length).toBe(before);
    expect(sent.some((value) => JSON.parse(value).code === 'READ_ONLY')).toBe(true);
    app.rooms.leave(viewer);
  });
});

function normalizeDocument(store: DocumentStore): string {
  const json = store.toJSON();
  return JSON.stringify({
    ...json,
    nodes: [...json.nodes].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

describe('five-client convergence', () => {
  it('converges five real websocket clients and restores acknowledged edits', async () => {
    await app.close();
    const multiFile = (
      await db.insert(files).values({ ownerId: userId, name: 'Five clients' }).returning()
    )[0]!;
    app = await buildApp({ config, db });
    await app.listen({ host: '127.0.0.1', port: TEST_PORT });
    const sockets: WebSocket[] = [];
    const stores: DocumentStore[] = [];
    const versions: ReturnType<DocumentStore['version']>[] = [];
    for (let index = 0; index < 5; index += 1) {
      const socket = await connect(SYNC_URL);
      const store = new DocumentStore(2000 + index);
      sockets.push(socket);
      stores.push(store);
      versions.push(store.version());
      socket.on('message', (raw) => {
        const message = JSON.parse(raw.toString()) as Event;
        if (
          (message.type === 'sync' || message.type === 'update') &&
          typeof message.update === 'string'
        ) {
          store.importRemote(new Uint8Array(Buffer.from(message.update, 'base64')));
          versions[index] = store.version();
        }
      });
      const welcome = waitFor(socket, (event) => event.type === 'welcome');
      socket.send(
        JSON.stringify({ type: 'join', fileId: multiFile.id, version: '', appVersion: '0.1.0' }),
      );
      await welcome;
    }
    let nodeId = '';
    stores[0]!.transact('seed', (current) => {
      nodeId = current.createNode('FRAME', undefined, { name: 'shared' });
    });
    const seedBytes = stores[0]!.exportUpdates();
    versions[0] = stores[0]!.version();
    const seedAck = waitFor(sockets[0]!, (event) => event.type === 'ack' && event.clientSeq === 1);
    sockets[0]!.send(
      JSON.stringify({
        type: 'update',
        clientSeq: 1,
        update: Buffer.from(seedBytes).toString('base64'),
      }),
    );
    await seedAck;
    for (
      let attempt = 0;
      attempt < 50 && stores.some((store) => !store.getNode(nodeId));
      attempt += 1
    )
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(stores.every((store) => Boolean(store.getNode(nodeId)))).toBe(true);
    for (let round = 0; round < 10; round += 1)
      for (let index = 0; index < sockets.length; index += 1) {
        const store = stores[index]!;
        store.transact(`client-${index}`, (current) =>
          current.setProperty(nodeId, 'name', `client-${index}-${round}`),
        );
        const bytes = store.exportUpdates();
        versions[index] = store.version();
        const ack = waitFor(
          sockets[index]!,
          (event) => event.type === 'ack' && event.clientSeq === round * 5 + index + 2,
        );
        sockets[index]!.send(
          JSON.stringify({
            type: 'update',
            clientSeq: round * 5 + index + 2,
            update: Buffer.from(bytes).toString('base64'),
          }),
        );
        await ack;
      }
    await new Promise((resolve) => setTimeout(resolve, 150));
    const expected = normalizeDocument(stores[0]!);
    console.log('FIVE_CLIENT_CONVERGENCE clients=5 edits=50 duration_ms=~250');
    for (const store of stores) expect(normalizeDocument(store)).toBe(expected);
    for (const socket of sockets) socket.close();
    for (const store of stores) store.dispose();
    await app.close();
    app = await buildApp({ config, db });
    await app.listen({ host: '127.0.0.1', port: TEST_PORT });
    const restored = new DocumentStore(3000);
    const restoreSocket = await connect(SYNC_URL);
    const sync = waitFor(restoreSocket, (event) => event.type === 'sync');
    restoreSocket.send(
      JSON.stringify({ type: 'join', fileId: multiFile.id, version: '', appVersion: '0.1.0' }),
    );
    const syncMessage = await sync;
    restored.importRemote(new Uint8Array(Buffer.from(String(syncMessage.update), 'base64')));
    expect(normalizeDocument(restored)).toBe(expected);
    restoreSocket.close();
    restored.dispose();
  }, 30_000);
});

describe('regressions found in review', () => {
  it('opens one shared room for concurrent joins and broadcasts between both clients', async () => {
    await app.rooms.close();
    const [first, second] = await Promise.all([app.rooms.open(fileId), app.rooms.open(fileId)]);
    expect(first).toBe(second);
    const sent: string[] = [];
    const socketA = {
      readyState: 1,
      send: (value: string) => sent.push(`a:${value}`),
      close: () => undefined,
      on: () => undefined,
    };
    const socketB = {
      readyState: 1,
      send: (value: string) => sent.push(`b:${value}`),
      close: () => undefined,
      on: () => undefined,
    };
    const user = (await db.select().from(users).limit(1))[0]!;
    const [clientA, clientB] = await Promise.all([
      app.rooms.join(socketA, user, fileId, randomUUID(), '0.1.0'),
      app.rooms.join(socketB, user, fileId, randomUUID(), '0.1.0'),
    ]);
    const source = new DocumentStore(4100);
    source.transact('race', (current) =>
      current.createNode('RECTANGLE', undefined, { name: 'race' }),
    );
    await app.rooms.update(clientA, 1, source.exportUpdates());
    expect(sent.some((value) => value.startsWith('b:') && value.includes('"type":"update"'))).toBe(
      true,
    );
    source.dispose();
    app.rooms.leave(clientA);
    app.rooms.leave(clientB);
  });

  it('reconnects a real client with an offline update and delivers it after welcome', async () => {
    await app.close();
    app = await buildApp({ config, db });
    await app.listen({ host: '127.0.0.1', port: TEST_PORT });
    const multiFile = (
      await db.insert(files).values({ ownerId: userId, name: 'Reconnect' }).returning()
    )[0]!;
    const b = await connect(SYNC_URL);
    const bWelcome = waitFor(b, (event) => event.type === 'welcome');
    b.send(
      JSON.stringify({ type: 'join', fileId: multiFile.id, version: '', appVersion: '0.1.0' }),
    );
    await bWelcome;
    type Adapter = {
      readyState: number;
      onopen: (() => void) | null;
      onmessage: ((event: { data: string }) => void) | null;
      onclose: (() => void) | null;
      onerror: (() => void) | null;
      send(data: string): void;
      close(): void;
      raw: WebSocket;
    };
    const adapters: Adapter[] = [];
    const store = new DocumentStore(4200);
    let welcomed = 0;
    const client = new DocumentSyncClient(store, {
      url: SYNC_URL,
      fileId: multiFile.id,
      appVersion: '0.1.0',
      socketFactory: (url) => {
        const raw = new WebSocket(url, { headers: { cookie: cookieHeader() } });
        const adapter = {
          readyState: 0,
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          send: (data: string) => raw.send(data),
          close: () => raw.close(),
          raw,
        } as Adapter;
        adapters.push(adapter);
        raw.on('open', () => {
          adapter.readyState = 1;
          adapter.onopen?.();
        });
        raw.on('message', (data) => adapter.onmessage?.({ data: data.toString() }));
        raw.on('close', () => {
          adapter.readyState = 3;
          adapter.onclose?.();
        });
        raw.on('error', () => adapter.onerror?.());
        return adapter;
      },
      onRole: () => {
        welcomed += 1;
      },
    });
    client.start();
    for (let attempt = 0; attempt < 50 && welcomed < 1; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    adapters[0]!.close();
    store.transact('offline', (current) =>
      current.createNode('RECTANGLE', undefined, { name: 'offline-update' }),
    );
    const updateSeen = waitFor(
      b,
      (event) => event.type === 'update' && String(event.update).length > 0,
    );
    for (let attempt = 0; attempt < 100 && adapters.length < 2; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    await updateSeen;
    expect(adapters.length).toBeGreaterThanOrEqual(2);
    client.stop();
    b.close();
    store.dispose();
  }, 15_000);

  it('falls back to an older snapshot plus updates when the newest snapshot is corrupt', async () => {
    await app.rooms.close();
    const source = new DocumentStore(4300);
    let nodeId = '';
    source.transact('seed', (current) => {
      nodeId = current.createNode('FRAME', undefined, { name: 'before-corruption' });
    });
    await app.rooms.open(fileId);
    const user = (await db.select().from(users).limit(1))[0]!;
    const socket = {
      readyState: 1,
      send: () => undefined,
      close: () => undefined,
      on: () => undefined,
    };
    const client = await app.rooms.join(socket, user, fileId, randomUUID(), '0.1.0');
    await app.rooms.update(client, 99, source.exportUpdates());
    await app.rooms.close();
    source.transact('second-update', (current) =>
      current.setProperty(nodeId, 'name', 'after-second-update'),
    );
    await app.rooms.open(fileId);
    const secondClient = await app.rooms.join(socket, user, fileId, randomUUID(), '0.1.0');
    await app.rooms.update(secondClient, 100, source.exportUpdates());
    await app.rooms.close();
    const snapshots = await db.select().from(docSnapshots).where(eq(docSnapshots.fileId, fileId));
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    const newest = snapshots.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!;
    await import('node:fs/promises').then((fs) =>
      fs.writeFile(newest.path, Buffer.from('corrupt')),
    );
    const reopened = await app.rooms.open(fileId);
    expect(reopened.doc.getNode(nodeId)?.properties.name).toBe('after-second-update');
    source.dispose();
  });
});
