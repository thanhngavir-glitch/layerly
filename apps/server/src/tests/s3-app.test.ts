import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PsdManifest } from '@design-studio/psd-io';
import { makePsd } from '@design-studio/psd-io/samples';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { projects, psdAssets } from '../db/schema.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { openTestDatabase } from './test-database.js';
import {
  credentials,
  hasMinio,
  Network,
  openTestBucket,
  variablesOf,
  type TestBucket,
} from './test-storage.js';

const MB = 1024 * 1024;
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const picture = (size = 1000) => Buffer.concat([PNG_HEAD, randomBytes(size - 8)]);
const layer = (name: string, left: number, paint: [number, number, number, number]) => ({
  name,
  left,
  top: 0,
  right: left + 10,
  bottom: 10,
  paint,
});
const makeFile = (seed: number) =>
  makePsd(40, 30, [
    layer('Back', 0, [seed, 20, 30, 255]),
    {
      name: 'Button',
      children: [layer('Left', 5, [0, 200, 0, 255]), layer('Right', 20, [0, 0, 200, 255])],
    },
  ]);

type Method = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE';
type Asset = { id: string; status: string; hash: string };

describe.skipIf(!hasMinio)('the app with its files in S3', () => {
  let bucket: TestBucket;
  let network: Network;
  let db: Database;
  let sql: SqlClient;
  let app: DesignStudioApp;
  let cookie = '';
  let folder = '';
  let url = '';
  const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-s3-app-'));
  const log: string[] = [];

  const call = (
    method: Method,
    path: string,
    payload?: object | Buffer,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method,
      url: `/api${path}`,
      ...(payload ? { payload } : {}),
      headers: {
        cookie,
        ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}),
        ...headers,
      },
    });
  const upload = async (content: Uint8Array) =>
    (await call('POST', '/blobs', Buffer.from(content))).json<{ hash: string }>().hash;
  const settled = async (id: string) => {
    let asset: Asset | undefined;
    await vi.waitFor(
      async () => {
        asset = (await call('GET', `/psds/${id}`)).json<Asset>();
        expect(['ready', 'failed']).toContain(asset.status);
      },
      { timeout: 20_000, interval: 50 },
    );
    return asset!;
  };
  const add = async (name: string, content: Uint8Array) => {
    const hash = await upload(content);
    return (await call('POST', `/projects/${folder}/psds`, { name, hash })).json<Asset>();
  };
  const open = async () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: url,
      DATA_DIR: dataDir,
      ...variablesOf({ ...bucket.settings, endpoint: await network.address }),
    });
    app = await buildApp({ config, db, logStream: { write: (line) => log.push(line) } });
    await app.ready();
  };

  beforeAll(async () => {
    bucket = await openTestBucket();
    network = new Network();
    ({ db, sql, url } = await openTestDatabase('design_studio_s3_test'));
    await open();
    const person = { email: 'ann@example.com', name: 'ann', password: 'password-1' };
    const reply = await call('POST', '/auth/signup', person, { cookie: '' });
    cookie = String(reply.headers['set-cookie']).split(';')[0]!;
    folder = (await call('POST', '/projects', { name: 'Folder' })).json().id;
  });
  afterAll(async () => {
    network?.become('fine');
    await app?.close();
    if (sql) await closeDatabase(sql);
    await network?.close();
    await bucket?.remove();
  });

  describe('pictures', () => {
    it('are in the bucket and come back with the same headers as from the disk', async () => {
      const content = picture(100_000);
      const hash = await upload(content);
      expect(hash).toBe(sha256(content));
      expect(await bucket.keys()).toContain(`app/blobs/${hash}`);
      expect(existsSync(join(dataDir, 'blobs'))).toBe(false);

      const whole = await call('GET', `/blobs/${hash}`);
      expect(whole.rawPayload.equals(content)).toBe(true);
      const headers = {
        etag: `"${hash}"`,
        'content-type': 'image/png',
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, max-age=31536000, immutable',
        'content-disposition': 'inline',
      };
      expect(whole.headers).toMatchObject({ ...headers, 'content-length': '100000' });
      const same = await call('GET', `/blobs/${hash}`, undefined, { 'if-none-match': `"${hash}"` });
      expect([same.statusCode, same.rawPayload.length]).toEqual([304, 0]);
      const head = await call('HEAD', `/blobs/${hash}`);
      expect([head.rawPayload.length, head.headers['content-length']]).toEqual([0, '100000']);
    });

    it('can be asked for in parts', async () => {
      const content = picture(100_000);
      const hash = await upload(content);
      const ask = (range: string, more = {}) =>
        call('GET', `/blobs/${hash}`, undefined, { range, ...more });
      const part = await ask('bytes=10-19');
      expect(part.statusCode).toBe(206);
      expect(part.headers).toMatchObject({
        'content-range': 'bytes 10-19/100000',
        'content-length': '10',
        'content-type': 'image/png',
        'x-content-type-options': 'nosniff',
      });
      expect(part.rawPayload.equals(content.subarray(10, 20))).toBe(true);
      expect((await ask('bytes=-5')).rawPayload.equals(content.subarray(-5))).toBe(true);
      const beyond = await ask('bytes=100000-');
      expect([beyond.statusCode, beyond.headers['content-range']]).toEqual([416, 'bytes */100000']);
      expect((await ask('bytes=0-9', { 'if-range': '"other"' })).statusCode).toBe(200);
    });

    it('are only for people who are signed in, and nobody can go around the server', async () => {
      const hash = await upload(picture());
      expect((await call('GET', `/blobs/${hash}`, undefined, { cookie: '' })).statusCode).toBe(401);
      const direct = `${bucket.settings.endpoint}/${bucket.settings.bucket}/app/blobs/${hash}`;
      expect((await fetch(direct)).status).toBe(403);
    });

    it('that are not what they say never reach the bucket', async () => {
      const before = await bucket.keys();
      const content = picture();
      const wrong = { 'x-blob-sha256': sha256(Buffer.from('other')) };
      expect((await call('POST', '/blobs', content, wrong)).statusCode).toBe(422);
      expect((await call('POST', '/blobs', Buffer.from('<html>'.repeat(50)))).statusCode).toBe(415);
      expect(await bucket.keys()).toEqual(before);
      expect(readdirSync(join(dataDir, 'derived/uploads'))).toEqual([]);
    });

    it('that arrive in parts are put together before they are stored', { timeout: 30_000 }, async () => {
      const content = picture(40 * MB);
      const start = { size: content.length, sha256: sha256(content) };
      const { id, partSize } = (await call('POST', '/blobs/uploads', start)).json();
      for (let part = 0; part * partSize < content.length; part += 1) {
        const bytes = content.subarray(part * partSize, (part + 1) * partSize);
        expect((await call('PUT', `/blobs/uploads/${id}/parts/${part}`, bytes)).statusCode).toBe(200);
      }
      expect(await bucket.keys()).not.toContain(`app/blobs/${start.sha256}`);

      // The storage goes away at the end, and nothing has to be sent again.
      network.become('refusing');
      const failed = await call('POST', `/blobs/uploads/${id}/complete`);
      expect([failed.statusCode, failed.json().error]).toEqual([503, 'storage_unavailable']);
      network.become('fine');
      expect((await call('POST', `/blobs/uploads/${id}/complete`)).statusCode).toBe(201);
      expect(sha256((await call('GET', `/blobs/${start.sha256}`)).rawPayload)).toBe(start.sha256);
      expect(await bucket.openUploads()).toEqual([]);
      expect((await call('POST', '/blobs/uploads', start)).json().blob.hash).toBe(start.sha256);
    });

    it('cannot be read while the storage is away, which is not the same as missing', async () => {
      const content = picture();
      const hash = sha256(content);
      const { client, settings } = bucket;
      const { PutObjectCommand } = await import('@aws-sdk/client-s3');
      const Key = `app/blobs/${hash}`;
      await client.send(new PutObjectCommand({ Bucket: settings.bucket, Key, Body: content }));
      const seen = await upload(picture(2000));
      network.become('failing');
      const reply = await call('GET', `/blobs/${hash}`);
      expect([reply.statusCode, reply.json().error]).toEqual([503, 'storage_unavailable']);
      expect(reply.headers['cache-control']).toBe('no-store');
      // What was used lately is on this computer as well.
      expect((await call('GET', `/blobs/${seen}`)).statusCode).toBe(200);
      network.become('fine');
      expect((await call('GET', `/blobs/${hash}`)).rawPayload.equals(content)).toBe(true);
      expect((await call('GET', `/blobs/${'a'.repeat(64)}`)).statusCode).toBe(404);
    });
  });

  it('keeps the pictures of files in the bucket', async () => {
    const { id } = (await call('POST', '/files', { name: 'Poster' })).json();
    const content = picture();
    const png = { 'content-type': 'image/png' };
    expect((await call('PUT', `/files/${id}/thumbnail`, content, png)).statusCode).toBe(200);
    expect(await bucket.keys()).toContain(`app/derived/thumbnails/${id}.png`);
    await app.close();
    await open();
    const files = (await call('GET', '/files')).json<{ id: string; thumbnailAt?: string }[]>();
    expect(files.find((file) => file.id === id)!.thumbnailAt).toBeTruthy();
    expect((await call('GET', `/files/${id}/thumbnail`)).rawPayload.equals(content)).toBe(true);
    await call('DELETE', `/files/${id}`);
    expect(await bucket.keys()).not.toContain(`app/derived/thumbnails/${id}.png`);
  });

  describe('PSD files', () => {
    it('are processed, shown and exported, and leave no files in progress', async () => {
      const content = makeFile(1);
      const { id, hash } = await add('a.psd', content);
      expect((await settled(id)).status).toBe('ready');
      const { children } = (await call('GET', `/psds/${id}/manifest`)).json<PsdManifest>();
      const hashes = [children[0]!, ...children[1]!.children!].map((node) => node.picture!.hash);
      for (const each of hashes) {
        const reply = await call('GET', `/psds/${id}/pictures/${each}`);
        expect(sha256(reply.rawPayload)).toBe(each);
      }
      const original = await call('GET', `/psds/${id}/original`);
      expect(original.rawPayload.equals(Buffer.from(content))).toBe(true);
      expect((await call('GET', `/psds/${id}/preview`)).headers['content-type']).toBe('image/webp');
      expect((await call('GET', `/psds/${id}/nodes/${children[1]!.id}`)).statusCode).toBe(200);
      const names = (await bucket.keys()).filter((key) => key.includes(hash));
      expect(names).toContain(`app/blobs/${hash}`);
      expect(names).toContain(`app/derived/psd/${hash}/groups/${children[1]!.id}.png`);
      expect(readdirSync(join(dataDir, 'derived/checkouts'))).toEqual([]);
      expect(readdirSync(join(dataDir, 'derived/psd'))).toEqual([]);

      expect((await call('POST', `/psds/${id}/pictures/keep`, { hashes })).json()).toEqual({
        missing: [],
      });
      expect(await bucket.keys()).toEqual(
        expect.arrayContaining(hashes.map((each) => `app/blobs/${each}`)),
      );
    });

    it('wait for the storage to come back instead of failing', { timeout: 30_000 }, async () => {
      const content = makeFile(2);
      const hash = await upload(content);
      // Without its copy, the server has to load the original.
      await app.close();
      const { rm } = await import('node:fs/promises');
      await rm(join(dataDir, 'derived/cache'), { recursive: true });
      const values = { projectId: folder, name: 'waits.psd', hash, size: content.length };
      const [row] = await db.insert(psdAssets).values(values).returning();
      network.become('failing');
      // The tests after this one need the storage, also when this one fails.
      onTestFinished(() => network.become('fine'));
      await open();
      await vi.waitFor(() => expect(log.join('')).toContain('psd_waits_for_storage'), 15_000);
      // The server writes that line before it puts the file back in line.
      await vi.waitFor(async () => {
        const [waiting] = await db.select().from(psdAssets).where(eq(psdAssets.id, row!.id));
        expect(waiting).toMatchObject({ status: 'queued', attempts: 0 });
      }, 10_000);
      network.become('fine');
      expect((await settled(row!.id)).status).toBe('ready');
    });

    it('are removed for good only when no entry uses them', async () => {
      const content = makeFile(3);
      const [first, second] = [await add('one.psd', content), await add('two.psd', content)];
      await Promise.all([settled(first.id), settled(second.id)]);
      const library = new PsdLibrary({
        versions: { keep: 20, days: 90, pickDays: 3 },
        editMinutes: 120,
        db,
        storage: app.storage,
        dataDir,
        limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
        log: { error: () => undefined },
      });
      const keys = async () => (await bucket.keys()).filter((key) => key.includes(first.hash));
      await call('DELETE', `/psds/${first.id}`);
      await library.purge(new Date(Date.now() + 1000));
      expect(await keys()).toContain(`app/blobs/${first.hash}`);
      await call('DELETE', `/psds/${second.id}`);
      await library.purge(new Date(Date.now() + 1000));
      expect(await keys()).toEqual([]);
      expect((await call('GET', `/blobs/${first.hash}`)).statusCode).toBe(404);
    });
  });

  it('never shows its keys to anybody', async () => {
    const config = await call('GET', '/config');
    expect(config.json()).not.toHaveProperty('s3');
    expect((await db.select().from(projects)).length).toBeGreaterThan(0);
    const everything = `${config.body}${JSON.stringify(config.headers)}${log.join('')}`;
    expect(log.join('')).toContain('storage_failed');
    for (const value of [credentials.accessKeyId, credentials.secretAccessKey, sql.options.pass])
      if (value) expect(everything.includes(String(value))).toBe(false);
  });
});
