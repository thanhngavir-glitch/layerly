import { mkdtempSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { DocumentStore, DocumentSyncClient, type SyncStatus } from '@design-studio/document';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type SqlClient } from '../db/index.js';
import { openTestDatabase } from './test-database.js';

/** Like a proxy that hangs up on connections which are quiet for this long. */
const IDLE_LIMIT_MS = 4000;
let sql: SqlClient;
let app: DesignStudioApp;
let proxy: Server;
let cookie = '';
let fileId = '';
const sockets = new Set<Socket>();
let hungUp = 0;

beforeAll(async () => {
  const database = await openTestDatabase('design_studio_network_test');
  sql = database.sql;
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: database.url,
    DATA_DIR: mkdtempSync(join(tmpdir(), 'design-studio-network-')),
  });
  app = await buildApp({ config, db: database.db, logStream: { write: () => {} } });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  proxy = createServer((visitor) => {
    const target = connect(port, '127.0.0.1');
    for (const [one, other] of [
      [visitor, target],
      [target, visitor],
    ] as const) {
      sockets.add(one);
      one.pipe(other);
      one.on('error', () => {});
      one.on('close', () => {
        sockets.delete(one);
        other.destroy();
      });
    }
    visitor.setTimeout(IDLE_LIMIT_MS, () => {
      hungUp += 1;
      visitor.destroy();
    });
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const signup = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email: 'net@example.com', name: 'Net', password: 'long enough' },
  });
  cookie = String(signup.headers['set-cookie']).split(';')[0]!;
  const file = await app.inject({ method: 'POST', url: '/api/files', headers: { cookie }, payload: {} });
  fileId = file.json().id;
});
afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  proxy.close();
  await app.close();
  await closeDatabase(sql);
});

function openFile() {
  const { port } = proxy.address() as AddressInfo;
  const store = DocumentStore.replica();
  const statuses: SyncStatus[] = [];
  const client = new DocumentSyncClient(store, {
    url: `ws://127.0.0.1:${port}/sync`,
    fileId,
    appVersion: '0.1.0',
    socketFactory: (url) => new WebSocket(url, { headers: { cookie } }) as never,
    onStatus: (status) => statuses.push(status),
  });
  client.start();
  return { store, client, statuses };
}
const isSaved = ({ statuses }: ReturnType<typeof openFile>) =>
  vi.waitFor(() => expect(statuses.at(-1)).toBe('saved'), { timeout: 8000 });

it('keeps a quiet connection open through a proxy', async () => {
  const person = openFile();
  await isSaved(person);
  await new Promise((resolve) => setTimeout(resolve, IDLE_LIMIT_MS * 1.75));
  expect(hungUp).toBe(0);
  expect(person.statuses).not.toContain('offline');
  person.client.stop();
}, 20_000);

it('comes back by itself and loses nothing that was drawn in the meantime', async () => {
  const people = [openFile(), openFile()] as const;
  await Promise.all(people.map(isSaved));
  const page = people[0].store.getChildren()[0]!;
  const draw = ({ store }: (typeof people)[number], name: string) =>
    store.transact('draw', (current) => void current.createNode('RECTANGLE', page, { name }));
  for (let round = 0; round < 3; round += 1) {
    draw(people[0], `first ${round}`);
    for (const socket of sockets) socket.destroy();
    draw(people[1], `second ${round}`);
    await vi.waitFor(() => expect(people.every(({ statuses }) => statuses.includes('offline'))).toBe(true));
  }
  const names = ({ store }: (typeof people)[number]) =>
    store.getChildren(page).map((id) => store.getNode(id)!.properties.name).sort();
  const wanted = [0, 1, 2].flatMap((round) => [`first ${round}`, `second ${round}`]).sort();
  await vi.waitFor(() => {
    for (const person of people) expect(names(person)).toEqual(wanted);
  }, { timeout: 8000 });
  await Promise.all(people.map(isSaved));
  for (const { client } of people) client.stop();
  const later = openFile();
  await isSaved(later);
  expect(names(later)).toEqual(wanted);
  later.client.stop();
}, 30_000);
