import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { makePsd, type MadeLayer } from '@design-studio/psd-io/samples';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { psdAssets, psdEdits, psdLinks, psdVersions } from '../db/schema.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { openTestDatabase } from './test-database.js';
import { hasMinio, openTestBucket, variablesOf, type TestBucket } from './test-storage.js';

const DAY_MS = 86_400_000;
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
const layer = (id: number, left: number, red = 200): MadeLayer => ({
  ...{ id, name: `Layer ${id}`, left, top: 0, right: left + 10, bottom: 10 },
  paint: [red, 20, 30, 255],
});
let seed = 0;
/** Two layers at places of their own. Every file is a new one, even at the same places. */
const makeFile = (first: number, second: number) => {
  seed += 1;
  const color = [seed % 256, seed >> 8, 0, 255] as const;
  return makePsd(60, 20, [layer(1, first), layer(2, second)], { composite: color });
};

type Person = { id: string; name: string };
type Psd = {
  id: string;
  name: string;
  hash: string;
  status: string;
  version: number;
  uploader: Person | null;
  editors: Person[];
};
type Version = {
  id: string;
  number: number;
  hash: string;
  source: string;
  restoredFrom: number | null;
  isConflict: boolean;
  isCurrent: boolean;
  author: Person | null;
};
type Method = 'GET' | 'POST' | 'DELETE';

// Files are processed one after the other, which takes long when the computer is busy.
vi.setConfig({ testTimeout: 30_000 });

describe.each(['local', 's3'] as const)('versions with files in storage: %s', (driver) => {
  describe.skipIf(driver === 's3' && !hasMinio)('the library', () => {
    let app: DesignStudioApp;
    let db: Database;
    let sql: SqlClient;
    let bucket: TestBucket | undefined;
    let ann = '';
    let ben = '';
    let folder = '';
    let roleOfBen: Role | null = 'editor';
    const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-versions-'));

    const call = (method: Method, path: string, payload?: object, cookie = ann) =>
      app.inject({ method, url: `/api${path}`, headers: { cookie }, ...(payload && { payload }) });
    const signup = async (name: string) => {
      const payload = { email: `${name}@example.com`, name, password: 'password-1' };
      const reply = await call('POST', '/auth/signup', payload, '');
      return String(reply.headers['set-cookie']).split(';')[0]!;
    };
    const store = async (content: Uint8Array) => {
      const headers = { cookie: ann, 'content-type': 'application/octet-stream' };
      const payload = Buffer.from(content);
      await app.inject({ method: 'POST', url: '/api/blobs', headers, payload });
      return sha256(content);
    };
    const add = async (name: string, content: Uint8Array, onConflict?: string, cookie = ann) => {
      const hash = await store(content);
      const path = `/projects/${folder}/psds`;
      return (await call('POST', path, { name, hash, onConflict }, cookie)).json<Psd>();
    };
    const save = async (
      id: string,
      content: Uint8Array,
      base: string,
      { older = [] as string[], cookie = ann } = {},
    ) => {
      const hash = await store(content);
      const reply = await call('POST', `/psds/${id}/versions`, { hash, base, older }, cookie);
      expect(reply.statusCode).toBe(200);
      return reply.json<{ version: Version; psd: Psd }>();
    };
    const psd = async (id: string) => (await call('GET', `/psds/${id}`)).json<Psd>();
    const versions = async (id: string) =>
      (await call('GET', `/psds/${id}/versions`)).json<Version[]>();
    const restore = async (id: string, versionId: string, base: string, cookie = ann) =>
      call('POST', `/psds/${id}/versions/${versionId}/restore`, { base }, cookie);
    const libraryWith = (keep: number, days = 90) =>
      new PsdLibrary({
        ...{ db, storage: app.storage, dataDir, versions: { keep, days, pickDays: 3 }, editMinutes: 120 },
        limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
        log: { error: () => undefined },
      });
    /** As if everything about this file had happened earlier. */
    const age = (id: string, days: number) =>
      db
        .update(psdVersions)
        .set({ createdAt: new Date(Date.now() - days * DAY_MS) })
        .where(eq(psdVersions.assetId, id));

    beforeAll(async () => {
      let url: string;
      ({ db, sql, url } = await openTestDatabase(`design_studio_versions_${driver}_test`));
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
      roleOfBen = 'editor';
      folder = (await call('POST', '/projects', { name: 'Sự kiện' })).json().id;
    });

    describe('history', () => {
      it('keeps every version with who, when and from where, exactly as it was', async () => {
        const [first, second, third] = [makeFile(0, 10), makeFile(1, 10), makeFile(2, 10)];
        const { id, hash } = await add('a.psd', first);
        await add('a.psd', second, 'replace', ben);
        await save(id, third, sha256(second));
        expect(await versions(id)).toMatchObject([
          { number: 3, source: 'computer', isCurrent: true, author: { name: 'ann' } },
          { number: 2, source: 'upload', isCurrent: false, author: { name: 'ben' } },
          { number: 1, source: 'upload', isCurrent: false, hash, isConflict: false },
        ]);
        expect(await psd(id)).toMatchObject({ version: 3, hash: sha256(third) });
        for (const [index, { id: version }] of (await versions(id)).entries()) {
          const reply = await call('GET', `/psds/${id}/versions/${version}/original`);
          expect(sha256(reply.rawPayload)).toBe(sha256([third, second, first][index]!));
          expect(reply.headers['content-disposition']).toContain(`(version ${3 - index}).psd`);
        }
      });

      it('does not grow when the same content is saved again', async () => {
        const content = makeFile(0, 10);
        const { id, hash } = await add('a.psd', content);
        expect((await save(id, content, hash)).version.number).toBe(1);
        await add('a.psd', content, 'replace');
        expect(await versions(id)).toHaveLength(1);
      });

      it('shows a picture of every version, also of one that never was the current one', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        await save(id, makeFile(1, 10), hash);
        const late = await save(id, makeFile(2, 10), hash);
        expect(late.version.isConflict).toBe(true);
        for (const { id: version } of await versions(id))
          for (const size of ['preview', 'thumbnail']) {
            const reply = await call('GET', `/psds/${id}/versions/${version}/${size}`);
            expect(reply.statusCode).toBe(200);
            expect(await sharp(reply.rawPayload).metadata()).toMatchObject({ width: 60 });
          }
      });

      it('brings an old version back as a new one', async () => {
        const [first, second] = [makeFile(0, 10), makeFile(1, 10)];
        const { id, hash } = await add('a.psd', first);
        await save(id, second, hash);
        const oldest = (await versions(id)).at(-1)!;
        expect((await restore(id, oldest.id, sha256(second), ben)).statusCode).toBe(200);
        expect(await versions(id)).toMatchObject([
          { number: 3, source: 'restore', restoredFrom: 1, hash, author: { name: 'ben' } },
          { number: 2, isCurrent: false },
          { number: 1, isCurrent: false },
        ]);
        await vi.waitFor(async () => expect(await psd(id)).toMatchObject({ hash, status: 'ready' }), {
          timeout: 20_000,
        });
      });

      it('does not bring a version back over one this person has not seen', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        await save(id, makeFile(1, 10), hash);
        const oldest = (await versions(id)).at(-1)!;
        const reply = await restore(id, oldest.id, hash);
        expect([reply.statusCode, reply.json().error]).toEqual([409, 'changed']);
        expect((await psd(id)).version).toBe(2);
      });

      it('starts with what was in the library before there were versions', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        await db.delete(psdVersions).where(eq(psdVersions.assetId, id));
        const migrations = resolve(import.meta.dirname, '../db/migrations');
        await sql.unsafe(readFileSync(join(migrations, '0004_psd_versions.sql'), 'utf8'));
        expect(await versions(id)).toMatchObject([
          { number: 1, hash, source: 'upload', isCurrent: true, author: { name: 'ann' } },
        ]);
      });
    });

    describe('saving on a computer', () => {
      it('keeps both when somebody else saved in the meantime', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        const [mine, theirs] = [makeFile(1, 10), makeFile(2, 10)];
        await save(id, theirs, hash, { cookie: ben });
        const late = await save(id, mine, hash);
        expect(late.version).toMatchObject({ isConflict: true, isCurrent: false, number: 3 });
        expect(late.psd).toMatchObject({ hash: sha256(theirs), version: 2 });
        // A lost answer makes the computer ask again.
        expect((await save(id, mine, hash)).version.id).toBe(late.version.id);
        // They choose their own version after they have seen both.
        const reply = await restore(id, late.version.id, sha256(theirs));
        expect(reply.json<Psd>().hash).toBe(sha256(mine));
        expect(await versions(id)).toHaveLength(4);
      });

      it('gives the place to one of two people who save at the same moment', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        const saved = await Promise.all([
          save(id, makeFile(1, 10), hash),
          save(id, makeFile(2, 10), hash, { cookie: ben }),
        ]);
        expect(saved.map(({ version }) => version.isConflict).sort()).toEqual([false, true]);
        const all = await versions(id);
        expect(all.map(({ number }) => number)).toEqual([3, 2, 1]);
        expect(all.filter(({ isCurrent }) => isCurrent)).toHaveLength(1);
      });

      /** The app has written the second version over the first one on this computer. */
      const received = async () => {
        const [first, second] = [makeFile(0, 10), makeFile(0, 15)];
        const { id, hash } = await add('a.psd', first);
        await save(id, second, hash, { cookie: ben });
        return { id, first: hash, second: sha256(second) };
      };

      it('goes on from a version the app has written, when it was opened again', async () => {
        const { id, first, second } = await received();
        const { version } = await save(id, makeFile(3, 15), second, { older: [first] });
        expect(version).toMatchObject({ isConflict: false, isCurrent: true });
      });

      it('notices that Photoshop still had the version before open', async () => {
        const { id, first, second } = await received();
        const { version, psd: after } = await save(id, makeFile(3, 10), second, { older: [first] });
        expect(version).toMatchObject({ isConflict: true, isCurrent: false });
        expect(after.hash).toBe(second);
      });

      it('asks when it cannot tell which version was open', async () => {
        const { id, first, second } = await received();
        const { version } = await save(id, makeFile(3, 17), second, { older: [first] });
        expect(version.isConflict).toBe(true);
      });

      it('asks when a version it would have to compare with is not there any more', async () => {
        const { id, second } = await received();
        const gone = sha256(Buffer.from('gone'));
        const { version } = await save(id, makeFile(3, 15), second, { older: [gone] });
        expect(version.isConflict).toBe(true);
      });

      it('does not take work on a newer version for work on one that was brought back', async () => {
        const { id, first, second } = await received();
        const oldest = (await versions(id)).at(-1)!;
        await restore(id, oldest.id, second);
        const stale = await save(id, makeFile(3, 15), first, { older: [second] });
        expect(stale.version.isConflict).toBe(true);
        const fresh = await save(id, makeFile(4, 10), first, { older: [second] });
        expect(fresh.version.isConflict).toBe(false);
      });

      it('works while the file is still being processed, and needs its content', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        const next = await save(id, makeFile(1, 10), hash);
        expect((await save(id, makeFile(2, 10), next.psd.hash)).version.number).toBe(3);
        const missing = { hash: 'a'.repeat(64), base: hash };
        const reply = await call('POST', `/psds/${id}/versions`, missing);
        expect([reply.statusCode, reply.json().error]).toEqual([400, 'no_content']);
        expect((await call('POST', `/psds/${id}/versions`, { hash })).statusCode).toBe(400);
        await call('DELETE', `/psds/${id}`);
        const late = { hash: await store(makeFile(9, 9)), base: hash };
        expect((await call('POST', `/psds/${id}/versions`, late)).statusCode).toBe(404);
      });
    });

    describe('cleaning up', () => {
      const history = async (count: number) => {
        const contents = [makeFile(0, 10)];
        const { id } = await add('a.psd', contents[0]!);
        for (let index = 1; index < count; index += 1) {
          contents.push(makeFile(index, 10));
          await save(id, contents[index]!, sha256(contents[index - 1]!));
        }
        return { id, hashes: contents.map(sha256) };
      };
      const numbers = async (id: string) => (await versions(id)).map(({ number }) => number);
      const isStored = async (hash: string) =>
        (await call('GET', `/blobs/${hash}`)).statusCode === 200;

      it('keeps as many versions as wanted, and those of the last day', async () => {
        const { id, hashes } = await history(4);
        await libraryWith(2).versions.prune();
        expect(await numbers(id)).toEqual([4, 3, 2, 1]);
        await age(id, 2);
        await libraryWith(2).versions.prune();
        expect(await numbers(id)).toEqual([4, 3]);
        expect(await Promise.all(hashes.map(isStored))).toEqual([false, false, true, true]);
      });

      it('forgets versions that are too old, but never the current one', async () => {
        const { id } = await history(3);
        await age(id, 100);
        await libraryWith(20).versions.prune();
        expect(await numbers(id)).toEqual([3]);
      });

      it('keeps what a linked computer still has', async () => {
        const { id, hashes } = await history(3);
        const link = { id: randomUUID(), psdId: id, hash: hashes[0] };
        await call('POST', '/psds/links', { links: [link] });
        await age(id, 100);
        await libraryWith(1).versions.prune();
        expect(await numbers(id)).toEqual([3, 1]);
        const long = new Date(Date.now() - 100 * DAY_MS);
        await db.update(psdLinks).set({ seenAt: long }).where(eq(psdLinks.id, link.id));
        await libraryWith(1).versions.prune();
        expect(await numbers(id)).toEqual([3]);
      });

      it('never removes content that another file or version uses', async () => {
        const { id, hashes } = await history(2);
        const shared = await call('POST', `/projects/${folder}/psds`, {
          name: 'copy.psd',
          hash: hashes[0],
        });
        await age(id, 100);
        await libraryWith(1).versions.prune();
        expect(await numbers(id)).toEqual([2]);
        expect(await isStored(hashes[0]!)).toBe(true);
        await call('DELETE', `/psds/${shared.json<Psd>().id}`);
        await libraryWith(1).purge(new Date(Date.now() + 1000));
        expect(await isStored(hashes[0]!)).toBe(false);
        expect(await isStored(hashes[1]!)).toBe(true);
      });

      it('removes all versions with a file that is deleted for good', async () => {
        const { id, hashes } = await history(3);
        await call('DELETE', `/psds/${id}`);
        await libraryWith(20).purge(new Date(Date.now() + 1000));
        expect(await Promise.all(hashes.map(isStored))).toEqual([false, false, false]);
      });
    });

    describe('people who work on a file', () => {
      it('are shown to everybody until they are done', async () => {
        const { id } = await add('a.psd', makeFile(0, 10));
        const reply = await call('POST', `/psds/${id}/editing`, undefined, ben);
        expect(reply.json<Psd>().editors).toMatchObject([{ name: 'ben' }]);
        await call('POST', `/psds/${id}/editing`);
        const list = (await call('GET', `/projects/${folder}/psds`)).json<{ psds: Psd[] }>();
        expect(list.psds[0]!.editors.map(({ name }) => name)).toEqual(['ben', 'ann']);
        await call('DELETE', `/psds/${id}/editing`, undefined, ben);
        expect((await psd(id)).editors).toMatchObject([{ name: 'ann' }]);
      });

      it('are not shown any more when they saved nothing for a long time', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        const { team } = libraryWith(20);
        const idle = new Date(Date.now() - 121 * 60_000);
        const wait = () =>
          db.update(psdEdits).set({ activeAt: idle }).where(eq(psdEdits.assetId, id));
        await call('POST', `/psds/${id}/editing`);
        await wait();
        await save(id, makeFile(1, 10), hash);
        expect((await team.endIdleEdits()).size).toBe(0);
        await wait();
        expect([...(await team.endIdleEdits())]).toEqual([folder]);
        expect((await psd(id)).editors).toEqual([]);
      });
    });

    describe('linked computers', () => {
      type Linked = { id: string; psd: Psd; versionId: string; isKnown: boolean; folder: string };
      const follow = async (links: object[], cookie = ann) =>
        (await call('POST', '/psds/links', { links }, cookie)).json<Linked[]>();

      it('hear what the library has, and whether it knows what they have', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        const link = { id: randomUUID(), psdId: id, hash };
        const next = await save(id, makeFile(1, 10), hash, { cookie: ben });
        expect(await follow([link])).toMatchObject([
          {
            ...{ id: link.id, isKnown: true, versionId: next.version.id, folder: 'Sự kiện' },
            psd: { id, hash: next.psd.hash, version: 2, uploader: { name: 'ben' } },
          },
        ]);
        const other = { ...link, hash: 'b'.repeat(64) };
        expect(await follow([other])).toMatchObject([{ isKnown: false }]);
        await call('DELETE', `/psds/${id}`);
        expect(await follow([link])).toEqual([]);
      });

      it('belong to one person, and nobody else can see or change them', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        const link = { id: randomUUID(), psdId: id, hash };
        await follow([link]);
        const mine = async (cookie: string) =>
          (await call('GET', '/psds/links', undefined, cookie)).json<{ psdId: string }[]>();
        expect((await mine(ann)).some(({ psdId }) => psdId === id)).toBe(true);
        expect((await mine(ben)).some(({ psdId }) => psdId === id)).toBe(false);
        await follow([{ ...link, hash: null }], ben);
        await call('DELETE', `/psds/links/${link.id}`, undefined, ben);
        const [row] = await db.select().from(psdLinks).where(eq(psdLinks.id, link.id));
        expect(row?.hash).toBe(hash);
        await call('DELETE', `/psds/links/${link.id}`);
        expect((await mine(ann)).some(({ psdId }) => psdId === id)).toBe(false);
      });

      it('are found again by content in any version, or by name', async () => {
        const [first, second] = [makeFile(0, 10), makeFile(1, 10)];
        const { id, hash } = await add('Nút.psd', first);
        await save(id, second, hash);
        const reply = await call('POST', '/psds/match', {
          files: [
            { name: 'renamed.psd', hash },
            { name: 'Nút.psd'.normalize('NFD'), hash: 'c'.repeat(64) },
            { name: 'other.psd', hash: 'd'.repeat(64) },
          ],
        });
        const found = reply.json<{ psdId: string; isKnown: boolean }[][]>();
        const here = found.map((matches) => matches.filter(({ psdId }) => psdId === id));
        expect(here).toMatchObject([[{ isKnown: true }], [{ isKnown: false }], []]);
      });

      it('get an answer to nonsense that says so', async () => {
        for (const links of [undefined, 'x', [null], [{ id: 'x' }], [{ id: randomUUID() }]])
          expect((await call('POST', '/psds/links', { links })).statusCode).toBe(400);
        expect((await call('POST', '/psds/match', { files: [{ name: 1 }] })).statusCode).toBe(400);
      });
    });

    describe('news', () => {
      type Notice = { kind: string; psd: { id: string }; actor: Person; read: boolean };
      const notices = async (cookie: string) =>
        (await call('GET', '/psds/notices', undefined, cookie)).json<Notice[]>();
      const about = async (id: string, cookie: string) =>
        (await notices(cookie)).filter(({ psd: { id: other } }) => other === id);

      it('reach everybody who has linked the file, except who made them', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        for (const cookie of [ann, ben])
          await call('POST', '/psds/links', { links: [{ id: randomUUID(), psdId: id, hash }] }, cookie);
        await save(id, makeFile(1, 10), hash, { cookie: ben });
        expect(await about(id, ann)).toMatchObject([
          { kind: 'version', actor: { name: 'ben' }, read: false },
        ]);
        expect(await about(id, ben)).toEqual([]);
        await call('POST', '/psds/notices/read');
        expect(await about(id, ann)).toMatchObject([{ read: true }]);
      });

      it('tell both people about a conflict', async () => {
        const { id, hash } = await add('a.psd', makeFile(0, 10));
        await save(id, makeFile(1, 10), hash, { cookie: ben });
        await save(id, makeFile(2, 10), hash);
        for (const cookie of [ann, ben])
          expect(await about(id, cookie)).toMatchObject([
            { kind: 'conflict', actor: { name: 'ann' }, read: false },
          ]);
      });

      it('arrive at once when somebody starts and stops editing', async () => {
        const { id } = await add('a.psd', makeFile(0, 10));
        await vi.waitFor(async () => expect((await psd(id)).status).toBe('ready'), {
          timeout: 20_000,
        });
        if (!app.server.listening) await app.listen({ port: 0, host: '127.0.0.1' });
        const { port } = app.server.address() as AddressInfo;
        const socket = new WebSocket(`ws://127.0.0.1:${port}/api/psds/events`, {
          headers: { cookie: ben },
        });
        const heard: { projectId?: string }[] = [];
        socket.on('message', (text) => heard.push(JSON.parse(String(text))));
        await vi.waitFor(() => expect(heard).toHaveLength(1));
        await call('POST', `/psds/${id}/editing`);
        await vi.waitFor(() => expect(heard.at(-1)).toEqual({ projectId: folder }));
        const count = heard.length;
        await call('DELETE', `/psds/${id}/editing`);
        await vi.waitFor(() => expect(heard.length).toBeGreaterThan(count));
        socket.close();
      });
    });

    it('lets people who may only look see versions, but not change anything', async () => {
      const { id, hash } = await add('a.psd', makeFile(0, 10));
      await save(id, makeFile(1, 10), hash);
      const [newest, oldest] = await versions(id);
      const try_ = async (role: Role | null, method: Method, path: string, body?: object) => {
        roleOfBen = role;
        return (await call(method, `/psds/${id}${path}`, body, ben)).statusCode;
      };
      for (const path of ['/versions', `/versions/${oldest!.id}/original`]) {
        expect(await try_('viewer', 'GET', path)).toBe(200);
        expect(await try_(null, 'GET', path)).toBe(403);
      }
      const change = { hash, base: newest!.hash };
      expect(await try_('viewer', 'POST', '/versions', change)).toBe(403);
      expect(await try_('viewer', 'POST', '/editing')).toBe(403);
      const again = `/versions/${oldest!.id}/restore`;
      expect(await try_('viewer', 'POST', again, { base: newest!.hash })).toBe(403);
      roleOfBen = null;
      const link = { id: randomUUID(), psdId: id, hash };
      expect((await call('POST', '/psds/links', { links: [link] }, ben)).json()).toEqual([]);
      const files = [{ name: 'a.psd', hash }];
      const matches = (await call('POST', '/psds/match', { files }, ben)).json<unknown[][]>();
      expect(matches).toEqual([[]]);
      for (const path of ['/psds/links', '/psds/notices', `/psds/${id}/versions`])
        expect((await call('GET', path, undefined, '')).statusCode).toBe(401);
      // A version is only found through the file it belongs to.
      const other = await add('b.psd', makeFile(5, 5));
      const path = `/psds/${other.id}/versions/${oldest!.id}/original`;
      expect((await call('GET', path)).statusCode).toBe(404);
      const [row] = await db.select().from(psdAssets).where(eq(psdAssets.id, id));
      expect(row?.version).toBe(2);
    });
  });
});
