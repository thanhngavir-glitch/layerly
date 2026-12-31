import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Anchor, Effect, EffectKind, EffectLook, FileRole } from '@design-studio/effects';
import { makeApng, makePng, makeSpine, makeWebp } from '@design-studio/effects/samples';
import { makePsd, type MadeLayer } from '@design-studio/psd-io/samples';
import { eq } from 'drizzle-orm';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { psdAssets, psdEffectFiles, psdEffects } from '../db/schema.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { effectFiles, PsdEffects } from '../modules/psd-effects/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { LocalStorage } from '../storage/index.js';
import { migrate } from '../storage/transfer.js';
import { openTestDatabase } from './test-database.js';
import { hasMinio, openTestBucket, variablesOf, type TestBucket } from './test-storage.js';

const DAY_MS = 86_400_000;
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
let seed = 0;
/** Every picture is a new one, so that no test sees the files of another. */
const newFrame = (width = 20, height = 10) => {
  seed += 1;
  return { width, height, color: [seed % 256, seed >> 8, 90, 255] as const, duration: 50 };
};
const animation = () => ({ width: 20, height: 10, frames: [newFrame(), newFrame()] });
const makePoster = (names = ['Back', 'Front']) => {
  const { color } = newFrame();
  const layers = names.map(
    (name, index): MadeLayer => ({
      ...{ id: index + 3, name, left: 0, top: 0, right: 40, bottom: 20, paint: color },
    }),
  );
  return makePsd(40, 20, layers, { composite: color });
};

type Psd = { id: string; hash: string; status: string; effectCount: number };
type Made = [role: FileRole, name: string, content: Uint8Array];
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

vi.setConfig({ testTimeout: 30_000 });

describe.each(['local', 's3'] as const)('effects on PSDs with storage: %s', (driver) => {
  describe.skipIf(driver === 's3' && !hasMinio)('the server', () => {
    let app: DesignStudioApp;
    let db: Database;
    let sql: SqlClient;
    let bucket: TestBucket | undefined;
    let ann = '';
    let ben = '';
    let folder = '';
    let roleOfBen: Role | null = 'viewer';
    const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-effects-'));

    const call = (method: Method, path: string, payload?: object, cookie = ann) =>
      app.inject({ method, url: `/api${path}`, headers: { cookie }, ...(payload && { payload }) });
    const signup = async (name: string) => {
      const payload = { email: `${name}@example.com`, name, password: 'password-1' };
      const reply = await call('POST', '/auth/signup', payload, '');
      return String(reply.headers['set-cookie']).split(';')[0]!;
    };
    const store = async (content: Uint8Array, to = '/api/effect-files', cookie = ann) => {
      const headers = { cookie, 'content-type': 'application/octet-stream' };
      const payload = Buffer.from(content);
      const reply = await app.inject({ method: 'POST', url: to, headers, payload });
      return { status: reply.statusCode, hash: sha256(content) };
    };
    const newPsd = async (content = makePoster()): Promise<Psd> => {
      const { hash } = await store(content, '/api/blobs');
      const payload = { name: `${randomUUID()}.psd`, hash };
      return (await call('POST', `/projects/${folder}/psds`, payload)).json();
    };
    const ready = (id: string) =>
      vi.waitFor(async () => {
        const psd = (await call('GET', `/psds/${id}`)).json<Psd>();
        expect(psd.status).toBe('ready');
        return psd;
      }, 20_000);
    const request = async (
      kind: EffectKind,
      files: Made[],
      { name = 'Glow', ...look }: { name?: string } & Partial<EffectLook> = {},
    ) => ({
      ...{ kind, name, look },
      files: await Promise.all(
        files.map(async ([role, title, content]) => {
          return { role, name: title, hash: (await store(content)).hash };
        }),
      ),
    });
    const add = async (
      { id }: Psd,
      kind: EffectKind,
      files: Made[],
      more: { name?: string } & Partial<EffectLook> = {},
    ): Promise<Effect> => {
      const reply = await call('POST', `/psds/${id}/effects`, await request(kind, files, more));
      expect([reply.statusCode, reply.body]).toEqual([201, expect.any(String)]);
      return reply.json();
    };
    const addPicture = (psd: Psd, more = {}, content = makeWebp(animation())) =>
      add(psd, 'picture', [['picture', 'glow.webp', content]], more);
    const list = async ({ id }: Pick<Psd, 'id'>, cookie = ann) =>
      (await call('GET', `/psds/${id}/effects`, undefined, cookie)).json<{ effects: Effect[] }>()
        .effects;
    const unpack = async ({ id }: Psd, query = '', cookie = ann) => {
      const reply = await call('GET', `/psds/${id}/effects/export${query}`, undefined, cookie);
      expect(reply.statusCode).toBe(200);
      const files = unzipSync(new Uint8Array(reply.rawPayload));
      const text = new TextDecoder().decode(files['placement.txt']);
      return { files, lines: text.split('\n'), name: reply.headers['content-disposition'] };
    };
    const spine = (version: string, isBinary = false): Made[] => {
      const { skeleton, atlas, pages } = makeSpine({ version, pages: 2, isBinary });
      return [
        ['skeleton', skeleton.name, skeleton.content],
        ['atlas', atlas.name, atlas.content],
        ...pages.map(({ name, content }): Made => ['page', name, content]),
      ];
    };
    const effects = () =>
      new PsdEffects({ db, storage: app.storage, files: effectFiles(app.storage, dataDir) });
    const isStored = async (hash: string) =>
      (await app.storage.head(`effects/${hash}`)) !== undefined;

    beforeAll(async () => {
      let url: string;
      ({ db, sql, url } = await openTestDatabase(`design_studio_effects_${driver}_test`));
      if (driver === 's3') bucket = await openTestBucket();
      const config = loadConfig({
        ...{ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir },
        ...(bucket && variablesOf(bucket.settings)),
      });
      app = await buildApp({
        ...{ config, db, logStream: { write: () => undefined } },
        roleFor: (user, project) => (user.name === 'ben' ? roleOfBen : roleFor(user, project)),
      });
      await app.ready();
      ann = await signup('ann');
      ben = await signup('ben');
    });
    afterAll(async () => {
      await app?.close();
      if (sql) await closeDatabase(sql);
      await bucket?.remove();
      rmSync(dataDir, { recursive: true, force: true });
    });
    beforeEach(async () => {
      roleOfBen = 'viewer';
      folder = (await call('POST', '/projects', { name: 'Sự kiện' })).json().id;
    });

    describe('adding', () => {
      it('takes every kind, and everybody sees the same', async () => {
        const psd = await newPsd();
        const frames = [1, 2, 3].map((number): Made => {
          const { color } = newFrame();
          return ['frame', `glow_${number}.png`, makePng(8, 6, () => color)];
        });
        await addPicture(psd, { x: 5, y: 6.5 });
        await add(psd, 'sequence', frames, { fps: 12 });
        await add(psd, 'spine', spine('3.8.99'), { animation: 'spin', skin: 'default' });
        await add(psd, 'spine', spine('4.2.40'));
        await add(psd, 'file', [
          ['attachment', 'fire.unitypackage', Buffer.from(`anything ${randomUUID()}`)],
          ['picture', 'fire.png', makeApng(animation())],
        ]);
        const seen = await list(psd);
        expect(seen).toMatchObject([
          { kind: 'picture', look: { x: 5, y: 6.5, scale: 1, isLoop: true, order: 1 } },
          { kind: 'sequence', look: { fps: 12, order: 2 }, facts: { frames: 3 } },
          { kind: 'spine', look: { animation: 'spin' }, facts: { spine: '3.8.99' } },
          { kind: 'spine', facts: { spine: '4.2.40', box: { width: 128, height: 64 } } },
          { kind: 'file', facts: { frames: 2, duration: 0.1 } },
        ]);
        expect(seen[1]!.files.map(({ name }) => name)).toEqual(frames.map(([, name]) => name));
        expect(await list(psd, ben)).toEqual(seen);
        expect((await call('GET', `/psds/${psd.id}`)).json()).toMatchObject({ effectCount: 5 });
        const inFolder = (await call('GET', `/projects/${folder}/psds`)).json();
        expect(inFolder.psds).toMatchObject([{ effectCount: 5 }]);
      });

      it('says in plain words what is wrong, and keeps nothing', async () => {
        const psd = await newPsd();
        const still = makeWebp({ width: 20, height: 10, frames: [newFrame()] });
        const wrong: [EffectKind, Made[], string][] = [
          ['spine', spine('4.2.40').slice(0, 3), 'needs the picture sample2.png'],
          ['spine', spine('4.1.24'), 'exported from Spine 4.1.24'],
          ['picture', [['picture', 'a.webp', still]], 'not animated'],
          ['picture', [['picture', 'a.webp', Buffer.from('<svg onload="x()">')]], 'not a WebP'],
          ['file', [['attachment', 'a.unitypackage', Buffer.from('a')]], 'cannot be played here'],
        ];
        for (const [kind, files, reason] of wrong) {
          const reply = await call('POST', `/psds/${psd.id}/effects`, await request(kind, files));
          expect([reply.statusCode, reply.json().message]).toEqual([
            422,
            expect.stringContaining(reason),
          ]);
        }
        const unknown = { ...(await request('picture', [])), files: [] as object[] };
        unknown.files.push({ role: 'picture', name: 'a.webp', hash: sha256(Buffer.from('?')) });
        const missing = await call('POST', `/psds/${psd.id}/effects`, unknown);
        expect([missing.statusCode, missing.json().error]).toEqual([400, 'no_content']);
        expect(await list(psd)).toEqual([]);
      });

      it('never serves a file as a page or a script', async () => {
        const page = Buffer.from('<!doctype html><script>alert(1)</script>');
        const { hash } = await store(page);
        const reply = await call('GET', `/effect-files/${hash}`);
        expect(reply.headers).toMatchObject({
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
        });
        expect((await call('GET', `/effect-files/${hash}`, undefined, '')).statusCode).toBe(401);
        // The files of designs still have to be pictures.
        expect((await store(page, '/api/blobs')).status).toBe(415);
      });
    });

    describe('changing', () => {
      it('keeps what two people changed at the same time', async () => {
        const psd = await newPsd();
        const { id } = await addPicture(psd);
        const to = `/psds/${psd.id}/effects/${id}`;
        const anchor: Anchor = { side: 'below', photoshopId: 4, path: ['Front'], nth: 0 };
        await Promise.all([
          call('PATCH', to, { look: { x: 9, y: 8 } }),
          call('PATCH', to, { look: { opacity: 0.5, blend: 'additive' } }),
          call('PATCH', to, { look: { anchor }, name: '  Bright ' }),
        ]);
        const changed = { x: 9, y: 8, opacity: 0.5, blend: 'additive', anchor, speed: 1 };
        expect(await list(psd)).toMatchObject([{ name: 'Bright', look: changed }]);
        expect((await call('PATCH', to, { look: { anchor: null } })).json()).toMatchObject({
          look: { anchor: null, x: 9 },
        });
      });

      it('refuses values that make no sense', async () => {
        const psd = await newPsd();
        const { id } = await addPicture(psd);
        const looks = [{ scale: 0 }, { opacity: 2 }, { speed: -1 }, { fps: 0 }, { x: 1e9 }];
        for (const look of [...looks, { blend: 'multiply' }, { unknown: 1 }, { x: null }])
          expect((await call('PATCH', `/psds/${psd.id}/effects/${id}`, { look })).statusCode).toBe(
            400,
          );
        const other = await newPsd();
        for (const [method, path] of [
          ['PATCH', `/psds/${other.id}/effects/${id}`],
          ['DELETE', `/psds/${other.id}/effects/${id}`],
          ['POST', `/psds/${other.id}/effects/${id}/restore`],
          ['DELETE', `/psds/${psd.id}/effects/nothing`],
        ] as const)
          expect((await call(method, path, method === 'PATCH' ? {} : undefined)).statusCode).toBe(
            404,
          );
        expect(await list(psd)).toHaveLength(1);
      });

      it('brings a deleted effect back as it was', async () => {
        const psd = await newPsd();
        const effect = await addPicture(psd, { x: 3 });
        const to = `/psds/${psd.id}/effects/${effect.id}`;
        expect((await call('DELETE', to)).statusCode).toBe(200);
        expect((await call('DELETE', to)).statusCode).toBe(404);
        expect(await list(psd)).toEqual([]);
        expect((await call('POST', `${to}/restore`)).json()).toEqual(effect);
        expect(await list(psd)).toEqual([effect]);
      });

      it('is for people who may write the library, and only then heard by everyone', async () => {
        const psd = await newPsd();
        const { id } = await addPicture(psd);
        await app.listen({ port: 0, host: '127.0.0.1' });
        const { port } = app.server.address() as AddressInfo;
        const news: object[] = [];
        const headers = { cookie: ben };
        const socket = new WebSocket(`ws://127.0.0.1:${port}/api/psds/events`, { headers });
        socket.on('message', (raw) => news.push(JSON.parse(String(raw))));
        await vi.waitFor(() => expect(news).toContainEqual({ ready: true }));
        const to = `/psds/${psd.id}/effects`;
        const more = await request('picture', [['picture', 'b.webp', makeWebp(animation())]]);
        for (const reply of [
          await call('POST', to, more, ben),
          await call('PATCH', `${to}/${id}`, { name: 'Mine' }, ben),
          await call('DELETE', `${to}/${id}`, undefined, ben),
          await call('POST', `${to}/${id}/restore`, undefined, ben),
        ])
          expect(reply.statusCode).toBe(403);
        await call('PATCH', `${to}/${id}`, { look: { x: 1 } });
        // Other files may still be on their way.
        const mine = () => news.filter((one) => 'effects' in one);
        await vi.waitFor(() => expect(mine()).toEqual([{ projectId: folder, effects: true }]));
        socket.close();
        roleOfBen = null;
        expect((await call('GET', to, undefined, ben)).statusCode).toBe(404);
        expect((await call('GET', `${to}/export`, undefined, ben)).statusCode).toBe(404);
      });
    });

    describe('the archive', () => {
      it('has the exact files and says where they belong', async () => {
        const psd = await newPsd();
        await ready(psd.id);
        const picture = makeWebp(animation());
        const package_ = Buffer.from(`anything ${randomUUID()}`);
        const anchor: Anchor = { side: 'above', photoshopId: 3, path: ['Back'], nth: 0 };
        await addPicture(psd, { name: 'Glow', x: 30, y: 12, scale: 2 }, picture);
        const files = spine('3.8.99', true).map(([role, title, content]): Made => {
          const forUnity = title.replace('.skel', '.skel.bytes').replace('.atlas', '.atlas.txt');
          return [role, forUnity, content];
        });
        await add(psd, 'spine', files, { name: 'Hero', anchor, animation: 'spin', rotation: 15 });
        await add(psd, 'file', [
          ['attachment', '../fire.unitypackage', package_],
          ['picture', 'fire.webp', picture],
        ]);
        const { files: packed, lines, name } = await unpack(psd, '', ben);
        expect(name).toContain('effects.zip');
        const same = (path: string, content: Uint8Array) =>
          expect(sha256(packed[path]!)).toBe(sha256(content));
        same('Glow/glow.webp', picture);
        const titles = ['sample.skel', 'sample.atlas', 'sample.png', 'sample2.png'];
        files.forEach(([, , content], index) => same(`Hero/${titles[index]}`, content));
        same('Glow 2/fire.unitypackage', package_);
        expect(Object.keys(packed)).toHaveLength(1 + 1 + files.length + 2);
        expect(Object.keys(packed).at(-1)).toBe('placement.txt');
        expect(Object.keys(packed).join()).not.toContain('.json');
        const at = (line: string) => lines.indexOf(line);
        for (const line of [
          ...['  Width: 40', '  Height: 20', '  Layer below: "Back"', '  Spine version: 3.8.99'],
          ...[
            '  Animation: spin',
            '  Skin: none',
            '  Rotation: 15',
            '    Hero/sample.skel (skeleton)',
          ],
          ...['  Layer below: "Front"', '  Position: x 30, y 12', '  Size: width 40, height 20'],
        ])
          expect(lines).toContain(line);
        // From back to front.
        expect(at('Effect: Hero')).toBeGreaterThan(0);
        expect(at('Effect: Glow')).toBeGreaterThan(at('Effect: Hero'));
      });

      it('has the JSON of Spine as it came, and says that there is nothing else', async () => {
        const psd = await newPsd();
        const files = spine('4.2.40');
        await add(psd, 'spine', files, { name: 'Hero' });
        const { files: packed, lines } = await unpack(psd);
        expect(sha256(packed['Hero/sample.json']!)).toBe(sha256(files[0]![2]));
        expect(lines.join('\n')).toContain('Spine only gave JSON for this skeleton');
      });

      it('can have only one of them', async () => {
        const psd = await newPsd();
        await addPicture(psd, { name: 'One' });
        const { id } = await addPicture(psd, { name: 'Two' });
        const { files, name } = await unpack(psd, `?only=${id}`);
        expect(Object.keys(files)).toEqual(['Two/glow.webp', 'placement.txt']);
        expect(name).toContain('Two effects.zip');
        const nothing = await call('GET', `/psds/${psd.id}/effects/export?only=${randomUUID()}`);
        expect(nothing.statusCode).toBe(404);
      });
    });

    describe('staying and going', () => {
      it('stays when the PSD gets a new version, and follows a renamed layer', async () => {
        const psd = await newPsd();
        await ready(psd.id);
        const anchor: Anchor = { side: 'above', photoshopId: 3, path: ['Back'], nth: 0 };
        const effect = await addPicture(psd, { anchor });
        const { hash } = await store(makePoster(['Ground', 'Front', 'New']), '/api/blobs');
        const saved = { hash, base: psd.hash, older: [] };
        expect((await call('POST', `/psds/${psd.id}/versions`, saved)).statusCode).toBe(200);
        expect((await ready(psd.id)).hash).toBe(hash);
        expect(await list(psd)).toEqual([effect]);
        const { lines } = await unpack(psd);
        expect(lines).toContain('  Layer below: "Ground"');
        expect(lines.join('\n')).toContain('isMissing no');
      });

      it('loses files only when no effect has them any more', async () => {
        const [psd, other] = [await newPsd(), await newPsd()];
        const shared = makeWebp(animation());
        const kept = await addPicture(psd, {}, shared);
        const gone = await addPicture(other, {}, shared);
        const alone = await addPicture(other);
        const { hash: upload } = await store(Buffer.from(randomUUID()));
        await call('DELETE', `/psds/${other.id}/effects/${gone.id}`);
        await call('DELETE', `/psds/${other.id}/effects/${alone.id}`);
        const [sharedHash, aloneHash] = [kept, alone].map(({ files }) => files[0]!.hash);
        await effects().cleanUp();
        for (const hash of [sharedHash!, aloneHash!, upload])
          expect(await isStored(hash)).toBe(true);
        await effects().cleanUp(Date.now() + 2 * DAY_MS);
        expect(await isStored(sharedHash!)).toBe(true);
        expect(await isStored(aloneHash!)).toBe(false);
        expect(await isStored(upload)).toBe(false);
        expect(await list(psd)).toEqual([kept]);
      });

      it('goes with the PSD, and leaves the same content alone where others need it', async () => {
        const content = makePoster();
        const [psd, other] = [await newPsd(content), await newPsd()];
        const file: Made[] = [
          ['attachment', 'source.psd', content],
          ['picture', 'a.webp', makeWebp(animation())],
        ];
        const effect = await add(other, 'file', file);
        const hash = sha256(content);
        const library = new PsdLibrary({
          ...{ db, storage: app.storage, dataDir, editMinutes: 120 },
          versions: { keep: 20, days: 90, pickDays: 3 },
          limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
          log: { error: () => undefined },
        });
        await call('DELETE', `/psds/${psd.id}`);
        await library.purge(new Date(Date.now() + 1000));
        await effects().cleanUp(Date.now() + 2 * DAY_MS);
        expect((await call('GET', `/blobs/${hash}`)).statusCode).toBe(404);
        expect(await isStored(hash)).toBe(true);
        await call('DELETE', `/psds/${other.id}`);
        // Until it is deleted for good, it can come back with its effects.
        expect(await db.$count(psdEffects, eq(psdEffects.assetId, other.id))).toBe(1);
        await library.purge(new Date(Date.now() + 1000));
        expect(await db.$count(psdAssets, eq(psdAssets.id, other.id))).toBe(0);
        expect(await db.$count(psdEffectFiles, eq(psdEffectFiles.effectId, effect.id))).toBe(0);
        await effects().cleanUp(Date.now() + 2 * DAY_MS);
        expect(await isStored(hash)).toBe(false);
      });

      it('moves to another storage together with everything else', async () => {
        const { files } = await addPicture(await newPsd());
        const target = mkdtempSync(join(tmpdir(), 'design-studio-effects-copy-'));
        const to = new LocalStorage(target);
        await migrate({ from: app.storage, to });
        expect(await to.head(`effects/${files[0]!.hash}`)).toMatchObject({ size: files[0]!.size });
        rmSync(target, { recursive: true, force: true });
      });
    });
  });
});
