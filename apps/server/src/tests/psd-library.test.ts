import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MANIFEST_VERSION, TEXTS_VERSION, walkNodes, type PsdManifest } from '@design-studio/psd-io';
import { makeHeader, makePsd, makeText, type MadeLayer } from '@design-studio/psd-io/samples';
import { eq, ne } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { projects, psdAssets } from '../db/schema.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { ProcessingError, runWorker } from '../modules/psd-library/run-worker.js';
import { MANIFEST_FILE, PsdStorage } from '../modules/psd-library/storage.js';
import { LocalStorage } from '../storage/index.js';
import { openTestDatabase } from './test-database.js';

const LIMITS = { memory: 2 * 1024 ** 3, timeoutMs: 60_000 };
const VERSIONS = { versions: { keep: 20, days: 90, pickDays: 3 }, editMinutes: 120 };
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});
const button = (seed: number): MadeLayer[] => [
  { name: 'Nền', ...box(0, 0, 40, 30), paint: [seed, 20, 30, 255] },
  {
    name: 'Nút: Mở hộp quà',
    children: [
      { name: 'Khung', ...box(5, 5, 25, 15), paint: [0, 200, 0, 255] },
      { name: 'Chữ', ...box(8, 8, 30, 12), paint: [255, 255, 255, 255] },
      { name: 'Ghi chú', ...box(0, 0, 40, 30), paint: [9, 9, 9, 255], hidden: true },
    ],
  },
  { name: 'Trống', children: [] },
];
const makeFile = (seed: number) =>
  makePsd(40, 30, button(seed), { composite: [seed, 20, 30, 255] });

type Asset = {
  id: string;
  name: string;
  hash: string;
  status: string;
  error: string | null;
  role: Role;
};
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
let app: DesignStudioApp;
let db: Database;
let sql: SqlClient;
let url = '';
let dataDir = '';
let ann = '';
let ben = '';
let folder = '';
/** What `ben` may do. */
let roleOfBen: Role | null = 'editor';

const call = (method: Method, path: string, payload?: object, cookie = ann) =>
  app.inject({ method, url: `/api${path}`, headers: { cookie }, ...(payload && { payload }) });
const signup = async (name: string) => {
  const payload = { email: `${name}@example.com`, name, password: 'password-1' };
  const reply = await call('POST', '/auth/signup', payload, '');
  return String(reply.headers['set-cookie']).split(';')[0]!;
};
const store = async (content: Uint8Array, cookie = ann) =>
  app.inject({
    method: 'POST',
    url: '/api/blobs',
    headers: { cookie, 'content-type': 'application/octet-stream' },
    payload: Buffer.from(content),
  });
const add = async (name: string, content: Uint8Array, onConflict?: string) => {
  const { hash } = (await store(content)).json<{ hash: string }>();
  return call('POST', `/projects/${folder}/psds`, { name, hash, onConflict });
};
const list = async () => (await call('GET', `/projects/${folder}/psds`)).json().psds as Asset[];
const settled = async (id: string): Promise<Asset> => {
  for (let round = 0; round < 400; round += 1) {
    const asset = (await call('GET', `/psds/${id}`)).json<Asset>();
    if (asset.status === 'ready' || asset.status === 'failed') return asset;
    await new Promise((wait) => setTimeout(wait, 50));
  }
  throw new Error('The file was not processed in time');
};
const addAndWait = async (name: string, content: Uint8Array) =>
  settled((await add(name, content)).json<Asset>().id);
const manifestOf = async (id: string) =>
  (await call('GET', `/psds/${id}/manifest`)).json<PsdManifest>();

async function open(): Promise<void> {
  const config = loadConfig({ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir });
  app = await buildApp({
    config,
    db,
    roleFor: (user, project) => (user.name === 'ben' ? roleOfBen : roleFor(user, project)),
  });
  await app.ready();
}

beforeAll(async () => {
  ({ db, sql, url } = await openTestDatabase('design_studio_psd_test'));
  dataDir = mkdtempSync(join(tmpdir(), 'design-studio-psd-'));
  await open();
  ann = await signup('ann');
  ben = await signup('ben');
});
afterAll(async () => {
  await app?.close();
  await closeDatabase(sql);
  rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(async () => {
  roleOfBen = 'editor';
  folder = (await call('POST', '/projects', { name: 'Sự kiện' })).json().id;
});

describe('folders', () => {
  it('are shared, can be renamed, and count what is in them', async () => {
    await addAndWait('a.psd', makeFile(1));
    expect((await call('PATCH', `/projects/${folder}`, { name: ' Tết ' })).statusCode).toBe(200);
    const seen = (await call('GET', '/projects', undefined, ben)).json() as { id: string }[];
    expect(seen.find(({ id }) => id === folder)).toMatchObject({
      name: 'Tết',
      count: 1,
      covers: [{ hash: sha256(makeFile(1)) }],
    });
  });

  it('hide their files when they are deleted, and bring them back', async () => {
    const { id } = await addAndWait('a.psd', makeFile(1));
    await call('DELETE', `/projects/${folder}`);
    expect((await call('GET', `/projects/${folder}/psds`)).statusCode).toBe(404);
    expect((await call('GET', `/psds/${id}`)).statusCode).toBe(404);
    expect((await call('POST', `/projects/${folder}/restore`)).statusCode).toBe(200);
    expect(await list()).toMatchObject([{ id, status: 'ready' }]);
  });
});

describe('files', () => {
  it('are processed and come back exactly as they were uploaded', async () => {
    const content = makeFile(2);
    const asset = await addAndWait('Màn hình chính.psd', content);
    expect(asset).toMatchObject({
      status: 'ready',
      width: 40,
      height: 30,
      layerCount: 4,
      groupCount: 2,
    });
    const original = await call('GET', `/psds/${asset.id}/original`);
    expect(sha256(original.rawPayload)).toBe(sha256(content));
    expect(original.headers['content-disposition']).toContain(
      `filename*=UTF-8''${encodeURIComponent('Màn hình chính.psd')}`,
    );
  });

  it('have a preview and a thumbnail from the picture Photoshop stored', async () => {
    const { id } = await addAndWait('a.psd', makeFile(200));
    for (const size of ['preview', 'thumbnail']) {
      const reply = await call('GET', `/psds/${id}/${size}`);
      expect(reply.headers['content-type']).toBe('image/webp');
      const { data, info } = await sharp(reply.rawPayload)
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(info).toMatchObject({ width: 40, height: 30 });
      expect(Math.abs(data[0]! - 200)).toBeLessThan(6);
    }
    expect((await manifestOf(id)).preview).toBe('photoshop');
  });

  it('get a preview made of their layers when Photoshop stored none', async () => {
    const { id } = await addAndWait('a.psd', makePsd(40, 30, button(120)));
    expect((await manifestOf(id)).preview).toBe('approximate');
    const { rawPayload } = await call('GET', `/psds/${id}/preview`);
    const { data, info } = await sharp(rawPayload).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) =>
      [...data.subarray((y * info.width + x) * info.channels)].slice(0, 3);
    expect(at(35, 25)[0]).toBeGreaterThan(110);
    expect(at(6, 13)[1]).toBeGreaterThan(150);
  });

  it('ask what to do when the name is taken, also when accents are stored differently', async () => {
    const first = await addAndWait('Mẫu.psd', makeFile(3));
    const refused = await add('Mẫu.psd'.normalize('NFD'), makeFile(4));
    expect([refused.statusCode, refused.json().error]).toEqual([409, 'name_taken']);

    expect((await add('Mẫu.psd', makeFile(4), 'keep-both')).json().name).toBe('Mẫu (2).psd');
    expect((await add('Mẫu.psd', makeFile(4), 'keep-both')).json().name).toBe('Mẫu (3).psd');

    const replaced = (await add('Mẫu.psd', makeFile(5), 'replace')).json<Asset>();
    expect(replaced).toMatchObject({ id: first.id, name: 'Mẫu.psd', hash: sha256(makeFile(5)) });
    expect(await settled(first.id)).toMatchObject({ status: 'ready', hash: sha256(makeFile(5)) });
    expect(await list()).toHaveLength(3);
  });

  it('give every file its own name when several people add the same one at once', async () => {
    const content = makeFile(6);
    await store(content);
    const replies = await Promise.all(
      Array.from({ length: 5 }, () => add('a.psd', content, 'keep-both')),
    );
    expect(new Set(replies.map((reply) => reply.json().name)).size).toBe(5);
  });

  it('can be deleted and brought back, even when the name was used again', async () => {
    const { id } = await addAndWait('a.psd', makeFile(7));
    await call('DELETE', `/psds/${id}`);
    expect(await list()).toHaveLength(0);
    expect((await call('GET', `/psds/${id}/original`)).statusCode).toBe(404);
    await add('a.psd', makeFile(8));
    expect((await call('POST', `/psds/${id}/restore`)).json()).toMatchObject({
      id,
      name: 'a (2).psd',
    });
    expect((await call('GET', `/psds/${id}/original`)).statusCode).toBe(200);
  });

  it('are only taken when they are Photoshop files and are stored already', async () => {
    expect((await store(Buffer.from('<html>'.repeat(20)))).statusCode).toBe(415);
    const missing = { name: 'a.psd', hash: 'a'.repeat(64) };
    expect((await call('POST', `/projects/${folder}/psds`, missing)).statusCode).toBe(400);
  });
});

describe('pictures of a file that was just replaced', () => {
  it('are still there for a page that knows the content before', async () => {
    const old = await addAndWait('a.psd', makeFile(26));
    const picture = (await manifestOf(old.id)).children[0]!.picture!.hash;
    const other = await addAndWait('other.psd', makeFile(27));
    // The new content has no pictures yet, and with this one there will never be any.
    const next = (await add('a.psd', makeHeader(300_000, 300_002), 'replace')).json<Asset>();
    expect(next.id).toBe(old.id);
    const status = async (path: string, cookie = ann) =>
      (await call('GET', `/psds/${old.id}/${path}`, undefined, cookie)).statusCode;

    const manifest = await call(
      'GET',
      `/psds/${old.id}/manifest?v=${old.hash}-${MANIFEST_VERSION}`,
    );
    expect(manifest.statusCode).toBe(200);
    expect(manifest.json<PsdManifest>().children[0]!.picture!.hash).toBe(picture);
    expect(await status(`preview?v=${old.hash}`)).toBe(200);
    expect(await status(`thumbnail?v=${old.hash}`)).toBe(200);
    expect(await status(`pictures/${picture}?v=${picture}&of=${old.hash}`)).toBe(200);

    // Whoever asks for the new content, or for that of another file, hears that it is not there.
    for (const hash of [next.hash, other.hash]) {
      expect(await status(`manifest?v=${hash}-${MANIFEST_VERSION}`)).toBe(409);
      expect(await status(`thumbnail?v=${hash}`)).toBe(409);
    }
    expect(await status('thumbnail')).toBe(409);
    roleOfBen = null;
    expect(await status(`thumbnail?v=${old.hash}`, ben)).toBe(403);
  });
});

describe('pictures of layers', () => {
  it('are the same for the viewer and for a download', async () => {
    const { id } = await addAndWait('a.psd', makeFile(9));
    const { children } = await manifestOf(id);
    const text = children[1]!.children![1]!;
    expect(text).toMatchObject({ name: 'Chữ', picture: { x: 8, y: 8, width: 22, height: 4 } });
    const picture = await call('GET', `/psds/${id}/pictures/${text.picture!.hash}`);
    const download = await call('GET', `/psds/${id}/nodes/${text.id}`);
    expect(sha256(picture.rawPayload)).toBe(text.picture!.hash);
    expect(download.rawPayload.equals(picture.rawPayload)).toBe(true);
    expect(download.headers['content-disposition']).toContain(encodeURIComponent('Chữ.png'));
  });

  it('are put together for a group without its hidden layers, and kept', async () => {
    const { id, hash } = await addAndWait('a.psd', makeFile(10));
    const group = (await manifestOf(id)).children[1]!;
    const [first, second] = await Promise.all([
      call('GET', `/psds/${id}/nodes/${group.id}`),
      call('GET', `/psds/${id}/nodes/${group.id}`),
    ]);
    expect(first.statusCode).toBe(200);
    expect(first.rawPayload.equals(second.rawPayload)).toBe(true);
    expect(first.headers['content-disposition']).toContain(encodeURIComponent('Mở hộp quà.png'));
    const { data, info } = await sharp(first.rawPayload)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 25, height: 10, channels: 4 });
    expect([...data.subarray(0, 4)]).toEqual([0, 200, 0, 255]);
    expect(readdirSync(join(dataDir, 'derived', 'psd', hash, 'groups'))).toEqual([
      `${group.id}.png`,
    ]);
  });

  it('stay where they are while somebody adds the same file again', async () => {
    const { id, hash } = await addAndWait('a.psd', makeFile(24));
    const { children } = await manifestOf(id);
    await call('GET', `/psds/${id}/nodes/${children[1]!.id}`);
    const storage = new PsdStorage(new LocalStorage(dataDir), dataDir);
    const paths = [
      storage.manifest(hash),
      storage.preview(hash, 'preview'),
      storage.group(hash, children[1]!.id),
    ];
    let isAlwaysThere = true;
    let isWatching = true;
    const watch = () => {
      isAlwaysThere &&= paths.every((path) => existsSync(join(dataDir, path)));
      if (isWatching) setImmediate(watch);
    };
    watch();
    const twin = await addAndWait('b.psd', makeFile(24));
    isWatching = false;
    expect(twin).toMatchObject({ status: 'ready', hash });
    expect(isAlwaysThere).toBe(true);
    expect(readdirSync(join(dataDir, 'derived', 'psd')).filter((x) => x.endsWith('.tmp'))).toEqual(
      [],
    );
  });

  it('say so when there is nothing to see', async () => {
    const { id } = await addAndWait('a.psd', makeFile(11));
    const empty = (await manifestOf(id)).children[2]!;
    const reply = await call('GET', `/psds/${id}/nodes/${empty.id}`);
    expect([reply.statusCode, reply.json().error]).toEqual([404, 'empty']);
    expect((await call('GET', `/psds/${id}/nodes/999`)).json().error).toBe('not_found');
  });

  it('never have to be loaded again when the address contains their version', async () => {
    const { id, hash } = await addAndWait('a.psd', makeFile(12));
    const fixed = await call('GET', `/psds/${id}/preview?v=${hash}`);
    expect(fixed.headers['cache-control']).toContain('immutable');
    expect((await call('GET', `/psds/${id}/preview`)).headers['cache-control']).toContain(
      'no-cache',
    );
  });
});

describe('words of text layers', () => {
  const written = (seed: number) =>
    makePsd(40, 30, [
      ...button(seed),
      makeText(9, 'Mở hộp quà\nNhận thưởng', { x: 2, y: 20, font: 'Inter' }),
      { name: 'Nhóm', children: [makeText(10, 'Đóng', { x: 2, y: 28, font: 'Inter' })] },
    ]);
  const textsFile = (hash: string) => new PsdStorage(app.storage, dataDir).texts(hash);
  const wordsOf = (id: string, query = '', cookie = ann) =>
    call('GET', `/psds/${id}/texts${query}`, undefined, cookie);

  it('are read from a file that was processed before, for anybody, and kept', async () => {
    const { id, hash } = await addAndWait('a.psd', written(71));
    expect(await app.storage.head(textsFile(hash))).toBeUndefined();
    roleOfBen = 'viewer';
    const replies = await Promise.all([wordsOf(id), wordsOf(id, '', ben)]);
    const nodes = [...walkNodes((await manifestOf(id)).children)].map(({ node }) => node);
    const numbers = nodes.filter(({ kind }) => kind === 'text').map((node) => node.id);
    expect(numbers).toHaveLength(2);
    for (const reply of replies)
      expect(reply.json()).toEqual({
        [numbers[0]!]: 'Mở hộp quà\nNhận thưởng',
        [numbers[1]!]: 'Đóng',
      });
    // The second time nothing is read from the original.
    const original = new PsdStorage(app.storage, dataDir).original(hash);
    const content = readFileSync(join(dataDir, original));
    await app.storage.remove(original);
    expect((await wordsOf(id)).json()[numbers[1]!]).toBe('Đóng');
    await app.storage.write(original, content);
    roleOfBen = null;
    expect((await wordsOf(id, '', ben)).statusCode).toBe(403);
    expect((await wordsOf(id, '', '')).statusCode).toBe(401);
  });

  it('can be kept by the browser, and belong to the version that a page shows', async () => {
    const { id, hash } = await addAndWait('a.psd', written(72));
    const query = `?v=${hash}-${TEXTS_VERSION}`;
    expect((await wordsOf(id, query)).headers['cache-control']).toContain('immutable');
    await add('a.psd', makeFile(73), 'replace');
    await settled(id);
    expect(Object.values((await wordsOf(id, query)).json())).toContain('Đóng');
    expect((await wordsOf(id)).json()).toEqual({});
  });

  it('are missed with a reason, and asked for again the next time', async () => {
    const { id, hash } = await addAndWait('a.psd', written(74));
    const original = new PsdStorage(app.storage, dataDir).original(hash);
    const content = readFileSync(join(dataDir, original));
    await app.storage.remove(original);
    const reply = await wordsOf(id);
    expect(reply.statusCode).toBe(422);
    expect(reply.json().message).toBe('The original file is missing.');
    await app.storage.write(original, content);
    expect((await wordsOf(id)).statusCode).toBe(200);
  });
});

describe('harmful and broken files', () => {
  it('fail with a reason while the server and the next file go on', async () => {
    const good = makeFile(13);
    const files = [
      ['gigantic.psd', makeHeader(300_000, 300_000)],
      ['cut-off.psd', good.slice(0, Math.floor(good.length * 0.4))],
      ['good.psd', good],
    ] as const;
    const added = [];
    for (const [name, content] of files) added.push((await add(name, content)).json<Asset>());
    const [gigantic, cutOff, next] = await Promise.all(added.map(({ id }) => settled(id)));
    expect(gigantic).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/too large \(300000 × 300000 pixels\)/),
    });
    expect(cutOff).toMatchObject({ status: 'failed', error: expect.stringMatching(/\w/) });
    expect(next).toMatchObject({ status: 'ready' });
    expect((await app.inject('/healthz')).statusCode).toBe(200);
    // The original of a failed file can still be downloaded.
    expect((await call('GET', `/psds/${gigantic!.id}/original`)).statusCode).toBe(200);
    expect((await call('GET', `/psds/${gigantic!.id}/manifest`)).statusCode).toBe(409);
    expect(
      readdirSync(join(dataDir, 'derived', 'psd')).filter((name) => name.endsWith('.tmp')),
    ).toEqual([]);
  });

  it('can be tried again', async () => {
    const { id } = await addAndWait('a.psd', makeHeader(300_000, 300_001));
    await call('POST', `/psds/${id}/retry`);
    expect((await settled(id)).status).toBe('failed');
  });

  it('are stopped when they take too much memory or time', async () => {
    const { hash } = (await store(makeFile(14))).json();
    const task = () => ({
      type: 'convert' as const,
      source: join(dataDir, 'blobs', hash),
      folder: mkdtempSync(join(dataDir, 'work-')),
      limits: { memory: LIMITS.memory, layers: 100 },
    });
    await expect(runWorker(task(), { ...LIMITS, timeoutMs: 1 })).rejects.toThrow(/took too long/);
    // Starting Node alone needs more than this, but the first look comes after half a second.
    const slow = runWorker({ ...task(), source: '/dev/zero' }, { ...LIMITS, memory: 1024 ** 2 });
    await expect(slow).rejects.toThrow(ProcessingError);
  });
});

describe('the queue', () => {
  const setStatus = (id: string, status: 'processing', attempts: number) =>
    db.update(psdAssets).set({ status, attempts }).where(eq(psdAssets.id, id));

  it('continues after the server was stopped in the middle of a file', async () => {
    const { id } = await addAndWait('a.psd', makeFile(15));
    await setStatus(id, 'processing', 1);
    await app.close();
    await open();
    expect((await settled(id)).status).toBe('ready');
  });

  it('gives up on a file that stopped the server again and again', async () => {
    const { id } = await addAndWait('a.psd', makeFile(16));
    await setStatus(id, 'processing', 3);
    await app.close();
    await open();
    expect(await settled(id)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('several times'),
    });
  });

  it('puts a file back in line when the server is closed while working on it', async () => {
    const { id } = (await add('a.psd', makeFile(17))).json<Asset>();
    await app.close();
    const [row] = await db.select().from(psdAssets).where(eq(psdAssets.id, id));
    expect(['queued', 'ready']).toContain(row!.status);
    await open();
    expect((await settled(id)).status).toBe('ready');
  });

  it('leaves deleted files alone until they are restored', async () => {
    await app.close();
    const values = { projectId: folder, name: 'a.psd', hash: sha256(makeFile(15)), size: 1 };
    const [row] = await db
      .insert(psdAssets)
      .values({ ...values, deletedAt: new Date() })
      .returning();
    await open();
    await new Promise((wait) => setTimeout(wait, 300));
    const [same] = await db.select().from(psdAssets).where(eq(psdAssets.id, row!.id));
    expect(same!.status).toBe('queued');
    await call('POST', `/psds/${row!.id}/restore`);
    expect((await settled(row!.id)).status).toBe('ready');
  });
});

describe('permissions', () => {
  const requests = (id: string, nodeId: number, picture: string) => ({
    reading: [
      ['GET', `/projects/${folder}/psds`],
      ['GET', `/psds/${id}`],
      ['GET', `/psds/${id}/original`],
      ['GET', `/psds/${id}/manifest`],
      ['GET', `/psds/${id}/preview`],
      ['GET', `/psds/${id}/thumbnail`],
      ['GET', `/psds/${id}/pictures/${picture}`],
      ['GET', `/psds/${id}/nodes/${nodeId}`],
    ] as [Method, string][],
    changing: [
      ['POST', `/projects/${folder}/psds`],
      ['PATCH', `/projects/${folder}`],
      ['POST', `/psds/${id}/retry`],
      ['DELETE', `/psds/${id}`],
      ['DELETE', `/projects/${folder}`],
    ] as [Method, string][],
  });
  const statuses = async (list: [Method, string][], cookie: string) => {
    const codes = new Set<number>();
    for (const [method, path] of list)
      codes.add((await call(method, path, undefined, cookie)).statusCode);
    return [...codes];
  };

  it('let a viewer look, download and export, but not change anything', async () => {
    const { id } = await addAndWait('a.psd', makeFile(18));
    const group = (await manifestOf(id)).children[1]!;
    const { reading, changing } = requests(id, group.id, group.children![0]!.picture!.hash);

    expect(await statuses([...reading, ...changing], '')).toEqual([401]);
    roleOfBen = 'viewer';
    expect(await statuses(reading, ben)).toEqual([200]);
    expect(await statuses(changing, ben)).toEqual([403]);
    expect((await call('GET', `/psds/${id}`, undefined, ben)).json().role).toBe('viewer');
    const everyFile = async (cookie: string) => (await call('GET', '/psds', undefined, cookie)).json();
    expect(await everyFile(ben)).toContainEqual(expect.objectContaining({ id, role: 'viewer' }));
    expect(await everyFile(ann)).toContainEqual(expect.objectContaining({ id, role: 'editor' }));
    expect((await call('GET', '/psds', undefined, '')).statusCode).toBe(401);
    roleOfBen = null;
    expect(await statuses([...reading, ...changing], ben)).toEqual([403]);
    const seen = (await call('GET', '/projects', undefined, ben)).json() as { id: string }[];
    expect(seen).toEqual([]);
    expect(await everyFile(ben)).toEqual([]);

    await call('DELETE', `/psds/${id}`);
    roleOfBen = 'viewer';
    expect((await call('POST', `/psds/${id}/restore`, undefined, ben)).statusCode).toBe(403);
    expect(await list()).toHaveLength(0);
  });
});

describe('news for other people', () => {
  const listen = async (cookie: string, headers: object = {}) => {
    if (!app.server.listening) await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/psds/events`, {
      headers: { cookie, ...headers },
    });
    const messages: { ready?: true; projectId?: string }[] = [];
    socket.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    const closed = new Promise<number>((done) => socket.on('close', done));
    return { socket, messages, closed };
  };

  it('arrive when a file is added, processed and deleted', async () => {
    const { socket, messages } = await listen(ben);
    await expect.poll(() => messages.length).toBe(1);
    const { id } = await addAndWait('a.psd', makeFile(19));
    // Added, started and finished.
    await expect
      .poll(() => messages.filter(({ projectId }) => projectId === folder).length)
      .toBe(3);
    await call('DELETE', `/psds/${id}`);
    await expect
      .poll(() => messages.filter(({ projectId }) => projectId === folder).length)
      .toBe(4);
    roleOfBen = null;
    await call('POST', `/psds/${id}/restore`);
    await new Promise((wait) => setTimeout(wait, 100));
    expect(messages).toHaveLength(5);
    socket.close();
  });

  it('are only for people who are signed in', async () => {
    expect(await (await listen('')).closed).toBe(1008);
  });
});

describe('design files with pictures of layers', () => {
  const pictureHashes = ({ children }: PsdManifest) =>
    [...walkNodes(children)].flatMap(({ node }) => node.picture?.hash ?? []);
  const keep = (id: string, hashes: unknown, cookie?: string) =>
    call('POST', `/psds/${id}/pictures/keep`, { hashes }, cookie);

  it('keep them when the file is deleted for good, also in a backup', async () => {
    const { id, hash } = await addAndWait('a.psd', makeFile(31));
    const hashes = pictureHashes(await manifestOf(id));
    expect(hashes).toHaveLength(4);
    expect((await call('GET', `/blobs/${hashes[0]}`)).statusCode).toBe(404);
    expect((await keep(id, hashes)).json()).toEqual({ missing: [] });

    const layer = {
      type: 'RECTANGLE',
      properties: {
        name: 'Nền',
        bounds: { x: 0, y: 0, width: 40, height: 30 },
        fills: [{ type: 'IMAGE', imageHash: hashes[0], scaleMode: 'FILL' }],
      },
    };
    const content = [
      { type: 'FRAME', properties: { name: 'a', clipContent: true }, children: [layer] },
    ];
    const made = await call('POST', '/files', { name: 'a', content });
    expect(made.statusCode).toBe(201);
    const { doc } = await app.rooms.open(made.json().id);
    const [frame] = doc.getChildren(doc.getChildren()[0]);
    expect(doc.getChildren(doc.getChildren()[0])).toHaveLength(1);
    expect(doc.getNode(frame!)).toMatchObject({ type: 'FRAME', properties: { name: 'a' } });
    expect(doc.getNode(doc.getChildren(frame)[0]!)!.properties.fills[0]!.imageHash).toBe(hashes[0]);

    await call('DELETE', `/psds/${id}`);
    const storage = new LocalStorage(dataDir);
    const library = new PsdLibrary({
      ...{ db, storage, dataDir, limits: LIMITS, ...VERSIONS },
      log: { error: () => {} },
    });
    await library.purge(new Date(Date.now() + 1000));
    expect((await call('GET', `/blobs/${hash}`)).statusCode).toBe(404);
    for (const each of hashes) {
      const reply = await call('GET', `/blobs/${each}`);
      expect(reply.headers['content-type']).toBe('image/png');
      expect(sha256(reply.rawPayload)).toBe(each);
    }
    expect(readdirSync(join(dataDir, 'blobs'))).toEqual(expect.arrayContaining(hashes));
  });

  it('are told which pictures the file does not have', async () => {
    const { id } = await addAndWait('a.psd', makeFile(32));
    const [known] = pictureHashes(await manifestOf(id));
    const unknown = 'a'.repeat(64);
    expect((await keep(id, [unknown, known])).json()).toEqual({ missing: [unknown] });
    for (const wrong of [undefined, 'text', ['../../secret'], [1]])
      expect((await keep(id, wrong)).statusCode).toBe(400);
    roleOfBen = null;
    expect((await keep(id, [known], ben)).statusCode).toBe(403);
    roleOfBen = 'viewer';
    expect((await keep(id, [known], ben)).statusCode).toBe(200);
  });

  it('start empty or with content that makes sense, and with nothing else', async () => {
    const count = async () => (await call('GET', '/files')).json().length as number;
    const before = await count();
    const wrong = [
      [{ type: 'PAGE', properties: {} }],
      [{ type: 'RECTANGLE', properties: { opacity: 7 } }],
      [{ type: 'GROUP', properties: {}, children: [{ type: 'NOTHING', properties: {} }] }],
      'text',
    ];
    for (const content of wrong)
      expect((await call('POST', '/files', { name: 'a', content })).statusCode).toBe(400);
    expect(await count()).toBe(before);
    expect((await call('POST', '/files', { name: 'a' })).statusCode).toBe(201);
  });
});

describe('cleaning up and backups', () => {
  const library = () =>
    new PsdLibrary({
      ...VERSIONS,
      db,
      storage: new LocalStorage(dataDir),
      dataDir,
      limits: LIMITS,
      log: { error: () => undefined },
    });
  const isStored = (hash: string) => existsSync(join(dataDir, 'blobs', hash));

  it('removes an original only when no entry uses it, deleted or not', async () => {
    const [shared, single] = [makeFile(20), makeFile(21)];
    const kept = await addAndWait('kept.psd', shared);
    const twin = await addAndWait('twin.psd', shared);
    const lonely = await addAndWait('lonely.psd', single);
    for (const { id } of [twin, lonely]) await call('DELETE', `/psds/${id}`);
    expect(isStored(lonely.hash)).toBe(true);

    expect((await library().purge(new Date(Date.now() - 60_000))).entries).toBe(0);
    expect(isStored(lonely.hash)).toBe(true);

    await library().purge(new Date(Date.now() + 1));
    expect([isStored(lonely.hash), isStored(twin.hash)]).toEqual([false, true]);
    expect((await call('GET', `/psds/${kept.id}/preview`)).statusCode).toBe(200);

    await call('DELETE', `/projects/${folder}`);
    await library().purge(new Date(Date.now() + 1));
    expect(isStored(kept.hash)).toBe(false);
  });

  const pgBin = process.env.PG_BIN;
  it.skipIf(!pgBin)(
    'leaves pictures out of the backup, because they can be made again',
    { timeout: 30_000 },
    async () => {
      await db.delete(projects).where(ne(projects.id, folder));
      const { id, hash } = await addAndWait('a.psd', makeFile(22));
      const before = await manifestOf(id);
      const target = mkdtempSync(join(tmpdir(), 'design-studio-backup-'));
      const env = { ...process.env, PATH: `${pgBin}:${process.env.PATH}` };
      const script = resolve(import.meta.dirname, '../../../../infra/backup.sh');
      execFileSync('bash', [script], {
        env: { ...env, DATABASE_URL: url, DATA_DIR: dataDir, BACKUP_DIR: target },
      });
      const [stamp] = readdirSync(target);
      const archive = join(target, stamp!, 'files.tar');
      const names = execFileSync('tar', ['-tf', archive], { encoding: 'utf8' }).split('\n');
      expect(names).toContain(`./blobs/${hash}`);
      expect(names.filter((name) => name.includes('derived'))).toEqual([]);

      // A server that starts from the backup: originals are there, pictures are not.
      await app.close();
      const oldDir = dataDir;
      dataDir = mkdtempSync(join(tmpdir(), 'design-studio-restored-'));
      execFileSync('tar', ['-xf', archive, '-C', dataDir]);
      const command = resolve(import.meta.dirname, '../psd-admin.ts');
      const output = execFileSync(process.execPath, ['--import', 'tsx', command, 'rebuild'], {
        env: { ...process.env, DATABASE_URL: url, DATA_DIR: dataDir },
        cwd: resolve(import.meta.dirname, '../..'),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).toString();
      expect(output).toMatch(/files are ready, 0 could not/);
      await open();
      expect(await manifestOf(id)).toEqual(before);
      const picture = before.children[0]!.picture!.hash;
      expect(
        sha256(readFileSync(join(dataDir, 'derived', 'psd', hash, 'pictures', `${picture}.png`))),
      ).toBe(picture);
      rmSync(target, { recursive: true, force: true });
      rmSync(oldDir, { recursive: true, force: true });
    },
  );

  it('processes a file again that an earlier version of the app has processed', async () => {
    const { id, hash } = await addAndWait('a.psd', makeFile(24));
    const manifest = await manifestOf(id);
    const pictures = join(dataDir, 'derived', 'psd', hash);
    renameSync(join(pictures, MANIFEST_FILE), join(pictures, 'manifest.json'));
    expect((await call('GET', `/psds/${id}/manifest`)).statusCode).toBe(409);
    expect((await settled(id)).status).toBe('ready');
    expect(await manifestOf(id)).toEqual(manifest);
  });

  it('lets browsers keep a manifest until the app reads files in another way', async () => {
    const { id, hash } = await addAndWait('a.psd', makeFile(25));
    const cached = async (version: string) =>
      (await call('GET', `/psds/${id}/manifest?v=${version}`)).headers['cache-control'];
    expect(await cached(`${hash}-${MANIFEST_VERSION}`)).toContain('immutable');
    expect(await cached(hash)).not.toContain('immutable');
  });

  it('makes missing pictures again when somebody asks for them', async () => {
    const { id, hash } = await addAndWait('a.psd', makeFile(23));
    rmSync(join(dataDir, 'derived', 'psd', hash), { recursive: true });
    expect((await call('GET', `/psds/${id}/manifest`)).statusCode).toBe(409);
    expect((await settled(id)).status).toBe('ready');
    expect((await call('GET', `/psds/${id}/manifest`)).statusCode).toBe(200);
  });
});
