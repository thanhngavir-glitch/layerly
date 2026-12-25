import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { PsdManifest } from '@design-studio/psd-io';
import { makePsd } from '@design-studio/psd-io/samples';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, createDatabase, type Database, type SqlClient } from '../db/index.js';
import { LocalStorage, readAll, S3Storage, StorageError } from '../storage/index.js';
import { migrate } from '../storage/transfer.js';
import { openTestDatabase, SERVER_URL } from './test-database.js';
import {
  credentials,
  hasMinio,
  Network,
  openTestBucket,
  variablesOf,
  type TestBucket,
} from './test-storage.js';

const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
const temporary = () => mkdtempSync(join(tmpdir(), 'design-studio-transfer-'));
const root = resolve(import.meta.dirname, '../../../..');
/** Every file with a digest of its content. */
const contentOf = (folder: string) =>
  Object.fromEntries(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => join(parentPath, name))
      .sort()
      .map((path) => [path.slice(folder.length + 1), sha256(readFileSync(path))]),
  );
const put = (folder: string, files: Record<string, string | Buffer>) => {
  for (const [key, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, key)), { recursive: true });
    writeFileSync(join(folder, key), content);
  }
};

describe.skipIf(!hasMinio)('moving between the data folder and S3', () => {
  let bucket: TestBucket;
  let network: Network;
  const openS3 = async (prefix = 'app/') =>
    new S3Storage({
      ...bucket.settings,
      prefix,
      endpoint: await network.address,
      workDir: temporary(),
      cacheBytes: 0,
      attempts: 1,
    });
  beforeAll(async () => {
    bucket = await openTestBucket();
    network = new Network();
  });
  afterAll(async () => {
    await network?.close();
    await bucket?.remove();
  });

  it('copies what lasts, says what it would do, and does nothing twice', async () => {
    const folder = temporary();
    const [one, two] = [randomBytes(1000), randomBytes(2000)];
    put(folder, {
      [`blobs/${sha256(one)}`]: one,
      [`blobs/${sha256(two)}`]: two,
      [`blobs/${sha256(two)}.1234.tmp`]: 'unfinished',
      'snapshots/file/1-a.loro.gz': 'snapshot',
      'derived/psd/abc/manifest-1.json': '{}',
      'derived/psd/abc/pictures/p.png': 'picture',
      'derived/psd/abc.1234.tmp/pictures/p.png': 'unfinished',
      'derived/thumbnails/file.png': 'old picture',
      'derived/uploads/1/0.part': 'unfinished',
      'derived/cache/x/blobs/y': 'a copy',
    });
    const before = contentOf(folder);
    const [local, s3] = [new LocalStorage(folder), await openS3('first/')];
    const nothing = { skipped: 0, damaged: [] };
    const bytes = 3000 + 8 + 2 + 7 + 11;
    const plan = await migrate({ from: local, to: s3, isDryRun: true });
    expect(plan).toEqual({ ...nothing, copied: 6, bytes });
    expect((await bucket.keys()).filter((key) => key.startsWith('first/'))).toEqual([]);

    expect(await migrate({ from: local, to: s3 })).toEqual({ ...nothing, copied: 6, bytes });
    expect((await bucket.keys()).filter((key) => key.startsWith('first/'))).toHaveLength(6);
    expect(await migrate({ from: local, to: s3 })).toMatchObject({ copied: 0, skipped: 6 });

    // A picture that was made again has the same name, and maybe the same size.
    const thumbnail = join(folder, 'derived/thumbnails/file.png');
    writeFileSync(thumbnail, 'new picture');
    const later = new Date(Date.now() + 5000);
    utimesSync(thumbnail, later, later);
    expect(await migrate({ from: local, to: s3 })).toMatchObject({ copied: 1, skipped: 5 });
    expect((await readAll(s3, 'derived/thumbnails/file.png'))!.toString()).toBe('new picture');
    expect(Object.keys(contentOf(folder))).toEqual(Object.keys(before));
  });

  it('goes on where it was interrupted, and never leaves half of a file', { timeout: 30_000 }, async () => {
    const folder = temporary();
    const contents = Array.from({ length: 40 }, () => randomBytes(200_000));
    put(folder, Object.fromEntries(contents.map((content) => [`blobs/${sha256(content)}`, content])));
    const [local, s3] = [new LocalStorage(folder), await openS3('second/')];
    const interrupted = migrate({
      from: local,
      to: s3,
      onProgress: ({ copied }) => {
        if (copied === 10) network.become('refusing');
      },
    });
    await expect(interrupted).rejects.toThrow(StorageError);
    network.become('fine');
    const there = (await bucket.keys()).filter((key) => key.startsWith('second/'));
    expect(there.length).toBeGreaterThanOrEqual(10);
    expect(there.length).toBeLessThan(40);
    const { copied, skipped } = await migrate({ from: local, to: s3 });
    expect([copied + skipped, skipped]).toEqual([40, there.length]);
    for (const content of contents)
      expect((await readAll(s3, `blobs/${sha256(content)}`))!.equals(content)).toBe(true);

    const back = temporary();
    network.become('cutting');
    await expect(migrate({ from: s3, to: new LocalStorage(back) })).rejects.toThrow(StorageError);
    network.become('fine');
    await migrate({ from: s3, to: new LocalStorage(back) });
    expect(contentOf(back)).toEqual(contentOf(folder));
  });

  it('does not spread damaged files, and names them', async () => {
    const folder = temporary();
    const good = randomBytes(1000);
    const damaged = `blobs/${sha256(Buffer.from('something else'))}`;
    put(folder, { [`blobs/${sha256(good)}`]: good, [damaged]: 'not that' });
    const s3 = await openS3('third/');
    const result = await migrate({ from: new LocalStorage(folder), to: s3 });
    expect(result).toMatchObject({ copied: 1, damaged: [damaged] });
    expect(await s3.head(damaged)).toBeUndefined();
  });

  describe('a whole app', () => {
    let db: Database;
    let sql: SqlClient;
    let url = '';
    let app: DesignStudioApp;
    let cookie = '';
    const dataDir = temporary();
    const s3Dir = temporary();
    const variables = () => ({ ...variablesOf(bucket.settings), S3_PREFIX: 'whole' });

    const run = async (driver: 'local' | 's3', address = url) => {
      const config = loadConfig({
        NODE_ENV: 'development',
        DATABASE_URL: address,
        DATA_DIR: driver === 's3' ? s3Dir : dataDir,
        ...(driver === 's3' ? variables() : {}),
      });
      app = await buildApp({ config, db, logStream: { write: () => {} } });
      await app.storage.check();
      await app.rooms.checkStorage();
      await app.ready();
    };
    const call = async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object | Buffer, type?: string) => {
      const binary = Buffer.isBuffer(payload) ? 'application/octet-stream' : undefined;
      const contentType = type ?? binary;
      return app.inject({
        method,
        url: `/api${path}`,
        ...(payload ? { payload } : {}),
        headers: { cookie, ...(contentType ? { 'content-type': contentType } : {}) },
      });
    };
    const admin = (args: string[], env: Record<string, string> = {}, input?: Buffer) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'src/storage-admin.ts', ...args], {
        cwd: join(root, 'apps/server'),
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          ENV_FILE: '/nowhere',
          DATABASE_URL: url,
          DATA_DIR: dataDir,
          ...variables(),
          ...env,
        },
        ...(input ? { input } : {}),
      });
    const picture = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      randomBytes(5000),
    ]);
    const psd = makePsd(40, 30, [
      { name: 'Back', left: 0, top: 0, right: 40, bottom: 30, paint: [7, 20, 30, 255] },
      { name: 'Front', left: 5, top: 5, right: 25, bottom: 15, paint: [0, 200, 0, 255] },
    ]);
    let fileId = '';
    let psdId = '';
    const drawn: string[] = [];
    /** Draws in the file like a person would, and saves a snapshot. */
    const draw = async (name: string) => {
      const socket = { readyState: 1, send: () => {}, close: () => {}, on: () => {} };
      const [person] = await sql`SELECT * FROM users LIMIT 1`;
      const user = { id: person!.id, isAdmin: true } as never;
      const client = await app.rooms.join(socket, user, fileId, name, '0.1.0', '', 'editor');
      const { DocumentStore } = await import('@design-studio/document');
      const own = DocumentStore.replica();
      const { doc } = await app.rooms.open(fileId);
      own.importRemote(doc.exportUpdates());
      own.transact('draw', (store) => {
        store.createNode('RECTANGLE', store.getChildren()[0], { name });
      });
      await app.rooms.update(client, 1, own.exportLocalUpdates(0));
      app.rooms.leave(client);
      await app.rooms.idle();
      drawn.push(name);
    };
    const namesIn = async () => {
      const { doc } = await app.rooms.open(fileId);
      return doc.getChildren(doc.getChildren()[0]).map((id) => doc.getNode(id)!.properties.name);
    };
    const everythingIsThere = async () => {
      expect(await namesIn()).toEqual(drawn);
      const { doc } = await app.rooms.open(fileId);
      const [placed] = doc.getChildren(doc.getChildren()[0]);
      const { fills } = doc.getNode(placed!)!.properties;
      expect(fills).toMatchObject([{ type: 'IMAGE', imageHash: sha256(picture) }]);
      const seen = await call('GET', `/blobs/${sha256(picture)}`);
      expect(seen.rawPayload.equals(picture)).toBe(true);
      expect((await call('GET', `/files/${fileId}/thumbnail`)).rawPayload.equals(picture)).toBe(true);
      const { children } = (await call('GET', `/psds/${psdId}/manifest`)).json<PsdManifest>();
      expect(children.map(({ name }) => name)).toEqual(['Back', 'Front']);
      const { hash } = children[0]!.picture!;
      expect(sha256((await call('GET', `/psds/${psdId}/pictures/${hash}`)).rawPayload)).toBe(hash);
      const original = await call('GET', `/psds/${psdId}/original`);
      expect(original.rawPayload.equals(Buffer.from(psd))).toBe(true);
      expect((await call('GET', `/psds/${psdId}/preview`)).statusCode).toBe(200);
      const threads = await call('GET', `/files/${fileId}/comments`);
      expect(threads.body).toContain('Make it bigger');
    };

    beforeAll(async () => {
      ({ db, sql, url } = await openTestDatabase('design_studio_transfer_test'));
      await run('local');
      const person = { email: 'ann@example.com', name: 'ann', password: 'password-1' };
      const reply = await call('POST', '/auth/signup', person);
      cookie = String(reply.headers['set-cookie']).split(';')[0]!;
      await call('POST', '/blobs', picture);
      const placed = {
        type: 'RECTANGLE',
        properties: {
          name: 'placed',
          fills: [{ type: 'IMAGE', imageHash: sha256(picture), scaleMode: 'FILL' }],
        },
      };
      drawn.push('placed');
      fileId = (await call('POST', '/files', { name: 'Poster', content: [placed] })).json().id;
      await call('PUT', `/files/${fileId}/thumbnail`, picture, 'image/png');
      const comment = { body: 'Make it bigger', mentions: [], pageId: 'page', x: 10, y: 10 };
      const made = await call('POST', `/files/${fileId}/comments`, comment);
      expect(made.statusCode, made.body).toBeLessThan(300);
      const folder = (await call('POST', '/projects', { name: 'Folder' })).json().id;
      const { hash } = (await call('POST', '/blobs', Buffer.from(psd))).json();
      psdId = (await call('POST', `/projects/${folder}/psds`, { name: 'a.psd', hash })).json().id;
      const status = async () => (await call('GET', `/psds/${psdId}`)).json().status;
      await vi.waitFor(async () => expect(await status()).toBe('ready'), 15_000);
      await draw('before');
      await everythingIsThere();
      await app.close();
    }, 30_000);
    afterAll(async () => {
      await app?.close();
      if (sql) await closeDatabase(sql);
    });

    it('goes to S3, works there, and comes back with what was made there', { timeout: 60_000 }, async () => {
      const source = contentOf(dataDir);
      await expect(run('s3')).rejects.toThrow('pnpm storage:migrate');
      const plan = admin(['migrate', '--to', 's3', '--dry-run']);
      expect(plan.stdout).toMatch(/Would copy \d+ files/);
      const moved = admin(['migrate', '--to', 's3']);
      expect([moved.status, moved.stderr]).toEqual([0, '']);
      expect(moved.stdout).toMatch(/Copied \d+ files.* 0 were there already\. 0 are damaged/);
      for (const value of Object.values(credentials)) expect(moved.stdout).not.toContain(value);
      expect(contentOf(dataDir)).toEqual(source);

      await run('s3');
      await everythingIsThere();
      await draw('in S3');
      await app.close();
      expect(existsSync(join(s3Dir, 'blobs'))).toBe(false);

      await expect(run('local')).rejects.toThrow('pnpm storage:migrate');
      expect(admin(['migrate', '--to', 'local']).stdout).toMatch(/Copied \d+ files/);
      await run('local');
      await everythingIsThere();
      await draw('back again');
      await everythingIsThere();
      await app.close();
      // And over there once more, for the next test.
      expect(admin(['migrate', '--to', 's3']).status).toBe(0);
    });

    const pgBin = process.env.PG_BIN;
    it.skipIf(!pgBin)('is restored from a backup in S3, also after the snapshots changed', { timeout: 90_000 }, async () => {
      const backups = temporary();
      const env = {
        PATH: `${pgBin}:${process.env.PATH}`,
        ENV_FILE: '/nowhere',
        DATABASE_URL: url,
        DATA_DIR: s3Dir,
        BACKUP_DIR: backups,
        KEEP: '2',
        STORAGE_COMMAND: `${process.execPath} --import tsx src/storage-admin.ts`,
        ...variables(),
      };
      const backUp = () => {
        const options = { env, cwd: join(root, 'apps/server'), encoding: 'utf8' as const };
        const { status, stdout, stderr } = spawnSync('bash', [join(root, 'infra/backup.sh')], options);
        expect(status, stderr).toBe(0);
        for (const value of Object.values(credentials)) expect(stdout + stderr).not.toContain(value);
        return stdout.trim().split('/').at(-1)!;
      };
      await run('s3');
      const expected = [...drawn];
      const stamp = backUp();
      // The originals are in the bucket already and not saved a second time.
      expect(readdirSync(join(backups, stamp))).toEqual(['database.dump']);
      const saved = (await bucket.keys()).filter((key) => key.includes(stamp));
      expect(saved).toContain(`whole/backups/${stamp}/database.dump`);
      expect(saved.filter((key) => key.includes('/blobs/'))).toEqual([]);

      // Later the server has replaced and removed every snapshot of that time.
      await draw('after the backup');
      await app.close();
      const old = (await sql`SELECT path FROM doc_snapshots ORDER BY created_at DESC OFFSET 1`).map(
        ({ path }) => String(path),
      );
      expect(old.length).toBeGreaterThan(0);
      for (const path of old) await app.storage.remove(/snapshots\/.*/.exec(path)![0]);

      const name = 'design_studio_restored_test';
      const server = postgres(`${SERVER_URL}/postgres`);
      await server.unsafe(`DROP DATABASE IF EXISTS ${name}`);
      await server.unsafe(`CREATE DATABASE ${name}`);
      await server.end();
      const file = join(temporary(), 'database.dump');
      const restored = admin(['restore', stamp, file]);
      expect([restored.status, restored.stderr]).toEqual([0, expect.stringContaining(stamp)]);
      const target = `${SERVER_URL}/${name}`;
      const { status, stderr } = spawnSync(join(pgBin!, 'pg_restore'), ['--no-owner', '-d', target, file], { encoding: 'utf8' });
      expect([status, stderr]).toEqual([0, '']);

      const previous = { db, sql };
      ({ db, sql } = createDatabase(target));
      drawn.splice(0, drawn.length, ...expected);
      await run('s3', target);
      await everythingIsThere();
      await app.close();
      await closeDatabase(sql);
      ({ db, sql } = previous);

      // Only the newest backups stay.
      const stamps = [stamp];
      for (let count = 0; count < 2; count += 1) {
        await new Promise((wait) => setTimeout(wait, 1100));
        stamps.push(backUp());
      }
      expect(admin(['backups']).stdout.trim().split('\n')).toEqual(stamps.slice(1).reverse());
      expect(readdirSync(backups).sort()).toEqual(stamps.slice(1));
      expect((await bucket.keys()).filter((key) => key.includes(stamp))).toEqual([]);
      const empty = admin(['backup', '20200101T000000Z'], {}, Buffer.alloc(0));
      expect([empty.status, empty.stderr]).toEqual([1, expect.stringContaining('empty')]);
      expect(admin(['restore', '20200101T000000Z', file]).stderr).toContain('There is no backup');
    });
  });
});
