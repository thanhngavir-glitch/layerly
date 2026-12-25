import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { DocumentStore, DocumentSyncClient, type SyncStatus } from '@design-studio/document';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { docSnapshots, docUpdates, files, users, type User } from '../db/schema.js';
import { LocalStorage, S3Storage, StorageError, type ObjectStorage } from '../storage/index.js';
import { RoomManager, snapshotKey } from '../sync/room-manager.js';
import { openTestDatabase } from './test-database.js';
import {
  credentials,
  hasMinio,
  Network,
  openTestBucket,
  variablesOf,
  type TestBucket,
} from './test-storage.js';

const temporary = () => mkdtempSync(join(tmpdir(), 'design-studio-outage-'));
const APP_VERSION = '0.1.0';
class FakeSocket {
  readyState = 1;
  closeCode?: number;
  readonly sent: { type: string }[] = [];
  send(data: string): void {
    this.sent.push(JSON.parse(data) as { type: string });
  }
  close(code?: number): void {
    this.closeCode = code;
    this.readyState = 3;
  }
  on(): void {
    /* the manager does not listen on the socket itself */
  }
}
function drawing(name: string): Uint8Array {
  const source = new DocumentStore();
  source.transact('draw', (store) => void store.createNode('RECTANGLE', undefined, { name }));
  const bytes = source.exportUpdates();
  source.dispose();
  return bytes;
}

describe.skipIf(!hasMinio)('documents while S3 has problems', () => {
  let bucket: TestBucket;
  let network: Network;
  let db: Database;
  let sql: SqlClient;
  let url = '';
  let user: User;
  let fileId = '';
  let rooms: RoomManager;
  let log: string[] = [];

  const openStorage = async (cacheBytes = 0) =>
    new S3Storage({
      ...bucket.settings,
      endpoint: await network.address,
      workDir: temporary(),
      cacheBytes,
      attempts: 1,
      timeoutMs: 700,
    });
  /** Like a new server on another computer: it has nothing but the database and the bucket. */
  const start = async (storage?: ObjectStorage, retentionMs?: number) => {
    storage ??= await openStorage();
    const logger = { error: (entry: unknown) => log.push(JSON.stringify(entry)) };
    return (rooms = new RoomManager(db, storage, APP_VERSION, logger, retentionMs));
  };
  const enter = async () => {
    const socket = new FakeSocket();
    const client = await rooms.join(socket, user, fileId, randomUUID(), APP_VERSION);
    let seq = 0;
    const draw = async (name: string) => {
      await rooms.update(client, (seq += 1), drawing(name));
      expect(socket.sent.filter(({ type }) => type === 'ack')).toHaveLength(seq);
    };
    return { socket, client, draw, leave: () => rooms.leave(client) };
  };
  const names = async () => {
    const { doc } = await rooms.open(fileId);
    return doc
      .getNodeIds()
      .map((id) => doc.getNode(id, false)!)
      .filter(({ type }) => type === 'RECTANGLE')
      .map(({ properties }) => properties.name)
      .sort();
  };
  const rows = () => db.select().from(docUpdates).where(eq(docUpdates.fileId, fileId));
  const snapshots = () =>
    db
      .select()
      .from(docSnapshots)
      .where(eq(docSnapshots.fileId, fileId))
      .orderBy(asc(docSnapshots.createdAt));
  /** Changes that no snapshot in the bucket contains. */
  const unsaved = async () => {
    const newest = (await snapshots()).at(-1)?.updateId ?? 0;
    return (await rows()).filter(({ id }) => id > newest).length;
  };
  /** Draws, and leaves a snapshot behind that contains it. */
  const drawAndSave = async (name: string) => {
    const person = await enter();
    await person.draw(name);
    person.leave();
    await rooms.idle();
  };

  beforeAll(async () => {
    bucket = await openTestBucket();
    network = new Network();
    ({ db, sql, url } = await openTestDatabase('design_studio_outage_test'));
    const person = { email: 'room@example.com', name: 'Room' };
    user = (await db.insert(users).values(person).returning())[0]!;
  });
  beforeEach(async () => {
    log = [];
    network.become('fine');
    fileId = (await db.insert(files).values({ ownerId: user.id, name: 'File' }).returning())[0]!.id;
    await start();
  });
  afterEach(() => rooms.close(1000));
  afterAll(async () => {
    if (sql) await closeDatabase(sql);
    await network?.close();
    await bucket?.remove();
  });

  it('removes stored changes only after their snapshot is in the bucket', async () => {
    await drawAndSave('one');
    const [snapshot] = await snapshots();
    expect(await bucket.keys()).toContain(`app/${snapshot!.path}`);
    expect(await rows()).toEqual([]);
    await start();
    expect(await names()).toEqual(['one']);
  });

  it.each(['refusing', 'failing', 'silent'] as const)(
    'people go on drawing while the storage is %s, and everything is saved later',
    async (weather) => {
      await drawAndSave('before');
      const person = await enter();
      network.become(weather);
      for (let count = 0; count < 5; count += 1) {
        const startedAt = Date.now();
        await person.draw(`during ${count}`);
        expect(Date.now() - startedAt).toBeLessThan(300);
      }
      // Leaving starts a snapshot, which cannot work now.
      person.leave();
      await rooms.idle();
      expect(log.join('')).toContain('snapshot_write_failed');
      expect(await unsaved()).toBe(5);
      expect(await snapshots()).toHaveLength(1);

      // The document is still here for whoever comes back.
      const again = await enter();
      await again.draw('later');
      again.leave();
      network.become('fine');
      const all = ['before', ...[0, 1, 2, 3, 4].map((count) => `during ${count}`), 'later'];
      await vi.waitFor(async () => expect(await unsaved()).toBe(0), 15_000);
      await start();
      expect(await names()).toEqual(all);
    },
    30_000,
  );

  it('loses nothing when the server stops while the storage is away', async () => {
    const person = await enter();
    await person.draw('one');
    network.become('silent');
    await person.draw('two');
    const startedAt = Date.now();
    await rooms.close(300);
    expect(Date.now() - startedAt).toBeLessThan(1000);
    network.become('fine');
    await start();
    expect(await names()).toEqual(['one', 'two']);
  });

  it.each(['refusing', 'failing', 'silent', 'cutting'] as const)(
    'never shows an older or empty document because the storage is %s',
    async (weather) => {
      await drawAndSave('first');
      await drawAndSave('second');
      if (weather === 'cutting') {
        const person = await enter();
        // Too large to arrive before the connection ends.
        const noise = Array.from({ length: 12_000 }, () => randomUUID()).join('');
        await person.draw(noise);
        person.leave();
        await rooms.idle();
      }
      const saved = await snapshots();
      expect(saved.length).toBeGreaterThan(1);
      await start();
      network.become(weather);
      const socket = new FakeSocket();
      const joining = rooms.join(socket, user, fileId, randomUUID(), APP_VERSION);
      await expect(joining).rejects.toThrow(StorageError);
      expect(socket.sent).toEqual([]);
      expect(await snapshots()).toEqual(saved);
      network.become('fine');
      expect((await names()).length).toBe(saved.length);
    },
    20_000,
  );

  it('uses the snapshot before when the newest one is broken or gone', async () => {
    const storage = await openStorage();
    await drawAndSave('first');
    await drawAndSave('second');
    const newest = (await snapshots()).at(-1)!;
    for (const damage of [
      () => storage.write(newest.path, gzipSync('nonsense')),
      () => storage.remove(newest.path),
    ]) {
      await damage();
      await start();
      expect(await names()).toEqual(['first', 'second']);
      expect(log.join('')).toContain('snapshot_read_failed');
    }
  });

  it('keeps the stored changes when the bucket did not keep the snapshot as it was', async () => {
    class ForgetfulStorage extends S3Storage {
      override async write(key: string, content: Uint8Array): Promise<void> {
        await super.write(key, content.subarray(0, content.length / 2));
      }
    }
    const { settings } = bucket;
    await start(new ForgetfulStorage({ ...settings, workDir: temporary(), cacheBytes: 0 }));
    await drawAndSave('kept');
    expect(await rows()).not.toEqual([]);
    expect(await snapshots()).toEqual([]);
    await rooms.close(100);
    await start();
    expect(await names()).toEqual(['kept']);
  });

  it('keeps an old snapshot in the list until the storage has removed it', async () => {
    const storage = await openStorage();
    class StubbornStorage extends S3Storage {
      override async remove(): Promise<void> {
        throw new StorageError('Not now');
      }
    }
    const stubborn = new StubbornStorage({ ...bucket.settings, workDir: temporary(), cacheBytes: 0 });
    await start(stubborn, 0);
    await drawAndSave('one');
    await sleep(5);
    await drawAndSave('two');
    expect(await snapshots()).toHaveLength(2);
    await start(storage, 0);
    await sleep(5);
    await drawAndSave('three');
    const left = await snapshots();
    expect(left).toHaveLength(1);
    const keys = (await bucket.keys()).filter((key) => key.includes(fileId));
    expect(keys).toEqual([`app/${left[0]!.path}`]);
    await start(storage);
    expect(await names()).toEqual(['one', 'three', 'two']);
  });

  it('stores the content of a new file before it depends on a snapshot', async () => {
    network.become('refusing');
    const content = [{ type: 'RECTANGLE' as const, properties: { name: 'placed' } }];
    await rooms.fillFile(fileId, content);
    await rooms.idle();
    await rooms.close(100);
    network.become('fine');
    await start();
    expect(await names()).toEqual(['placed']);
  });

  it('does not start with a storage that does not have the documents', async () => {
    await drawAndSave('one');
    const local = new RoomManager(db, new LocalStorage(temporary()), APP_VERSION);
    await expect(local.checkStorage()).rejects.toThrow('pnpm storage:migrate');
    await rooms.checkStorage();
  });

  it('finds a snapshot by an address from a data folder or from a bucket', () => {
    const key = `snapshots/${randomUUID()}/1-a.loro.gz`;
    expect(snapshotKey(key)).toBe(key);
    expect(snapshotKey(`/home/someone/snapshots/data/${key}`)).toBe(key);
    expect(snapshotKey('/etc/passwd')).toBeUndefined();
  });

  describe('a server that is killed', () => {
    let server: ChildProcess | undefined;
    let output = '';
    let port = 0;
    const cookie = async () => {
      const reply = await fetch(`http://127.0.0.1:${port}/api/auth/demo-login`);
      return reply.headers.getSetCookie()[0]!.split(';')[0]!;
    };
    const run = async () => {
      server = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
        cwd: resolve(import.meta.dirname, '../..'),
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          // The settings of the app on this computer stay out of it.
          ENV_FILE: '/nowhere',
          NODE_ENV: 'development',
          HOST: '127.0.0.1',
          PORT: String(port),
          DATABASE_URL: url,
          DATA_DIR: temporary(),
          DEMO_AUTO_LOGIN: '1',
          ...variablesOf({ ...bucket.settings, endpoint: await network.address }),
        },
      });
      for (const stream of [server.stdout!, server.stderr!])
        stream.on('data', (data) => (output += String(data)));
      const isUp = () => fetch(`http://127.0.0.1:${port}/healthz`).then(({ ok }) => ok);
      await vi.waitFor(async () => expect(await isUp()).toBe(true), 15_000);
    };
    const kill = async () => {
      if (!server || server.exitCode !== null || server.signalCode) return;
      const isGone = new Promise((done) => server!.once('exit', done));
      server.kill('SIGKILL');
      await isGone;
    };
    const visit = async () => {
      const store = DocumentStore.replica();
      const statuses: SyncStatus[] = [];
      const headers = { cookie: await cookie() };
      const client = new DocumentSyncClient(store, {
        url: `ws://127.0.0.1:${port}/sync`,
        fileId,
        appVersion: APP_VERSION,
        socketFactory: (address) => new WebSocket(address, { headers }) as never,
        onStatus: (status) => statuses.push(status),
      });
      client.start();
      const isSaved = () =>
        vi.waitFor(() => expect(statuses.at(-1)).toBe('saved'), { timeout: 15_000 });
      await isSaved();
      const seen = () => {
        const [page] = store.getChildren();
        return store.getChildren(page).map((id) => store.getNode(id)!.properties.name);
      };
      const draw = (name: string) =>
        store.transact('draw', (current) => {
          current.createNode('RECTANGLE', current.getChildren()[0], { name });
        });
      return { client, seen, draw, isSaved };
    };
    beforeAll(async () => {
      const free = createServer();
      await new Promise<void>((done) => free.listen(0, '127.0.0.1', done));
      port = (free.address() as AddressInfo).port;
      await new Promise((done) => free.close(done));
    });
    afterEach(kill);

    it('in the middle of a snapshot has lost nothing', { timeout: 120_000 }, async () => {
      const expected: string[] = [];
      // Writing, reading back and tidying up take more than a second in this weather.
      for (const [round, delay] of [100, 500, 900, 1300, 2500].entries()) {
        network.become('fine');
        await run();
        const person = await visit();
        await vi.waitFor(() => expect(person.seen().sort()).toEqual(expected), 5000);
        for (const part of ['a', 'b']) {
          person.draw(`${round}${part}`);
          expected.push(`${round}${part}`);
          await person.isSaved();
        }
        network.become('slow');
        person.client.stop();
        await sleep(delay);
        await kill();
      }
      network.become('fine');
      await run();
      const person = await visit();
      await vi.waitFor(() => expect(person.seen().sort()).toEqual(expected), 5000);
      person.client.stop();
      for (const value of Object.values(credentials)) expect(output.includes(value)).toBe(false);
    });

    it('or cannot reach the storage lets people in again by itself', { timeout: 60_000 }, async () => {
      await run();
      const person = await visit();
      person.draw('one');
      await person.isSaved();
      network.become('refusing');
      person.draw('two');
      await person.isSaved();
      // Somebody else can still open the file, because it is open already.
      const other = await visit();
      await vi.waitFor(() => expect(other.seen()).toEqual(['one', 'two']), 5000);
      other.client.stop();
      person.client.stop();
      await sleep(300);

      const closed = await visit();
      await vi.waitFor(() => expect(closed.seen()).toEqual(['one', 'two']), 5000);
      closed.draw('three');
      await closed.isSaved();
      network.become('fine');
      closed.client.stop();
      await vi.waitFor(async () => expect(await unsaved()).toBe(0), 20_000);
      const last = await visit();
      await vi.waitFor(() => expect(last.seen()).toEqual(['one', 'two', 'three']), 5000);
      last.client.stop();
    });
  });
});
