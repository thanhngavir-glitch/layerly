import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PsdManifest } from '@design-studio/psd-io';
import { makePsd, type MadeLayer } from '@design-studio/psd-io/samples';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { psdUnusedContents, psdVersions } from '../db/schema.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { PsdStorage } from '../modules/psd-library/storage.js';
import { openTestDatabase } from './test-database.js';
import { hasMinio, openTestBucket, variablesOf, type TestBucket } from './test-storage.js';

const DAY_MS = 86_400_000;
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
let seed = 0;
const layer = (id: number, left: number): MadeLayer => ({
  ...{ id, name: `Layer ${id}`, left, top: 0, right: left + 10, bottom: 10 },
  paint: [200, 20, 30, 255],
});
/** Two layers at places of their own. Every file is a new one, even at the same places. */
const makeFile = (first = 0, second = 20) => {
  seed += 1;
  const color = [seed % 256, seed >> 8, 0, 255] as const;
  return makePsd(60, 20, [layer(1, first), layer(2, second)], { composite: color });
};

type Person = { id: string; name: string; cookie: string };
type Psd = { id: string; name: string; hash: string; version: number; status: string };
type Version = {
  id: string;
  number: number;
  hash: string;
  size: number;
  restoredFrom: number | null;
  isCurrent: boolean;
  isConflict: boolean;
  isPicked: boolean;
  pickedAt: string | null;
  pickedBy: { name: string } | null;
  expiresAt: string | null;
};
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

vi.setConfig({ testTimeout: 30_000 });

describe.each(['local', 's3'] as const)('picking a version, files in storage: %s', (driver) => {
  describe.skipIf(driver === 's3' && !hasMinio)('the library', () => {
    let app: DesignStudioApp;
    let db: Database;
    let sql: SqlClient;
    let bucket: TestBucket | undefined;
    let [admin, lead, ann, ben] = [] as unknown as [Person, Person, Person, Person];
    let folder = '';
    const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-picks-'));

    const call = async (who: Person, method: Method, path: string, payload?: object) => {
      const url = `/api${path}`;
      const headers = { cookie: who.cookie };
      const reply = await app.inject({ method, url, headers, ...(payload && { payload }) });
      return { status: reply.statusCode, body: reply.json() as any };
    };
    const signup = async (name: string): Promise<Person> => {
      const payload = { email: `${name.toLowerCase()}@example.com`, name, password: 'password-1' };
      const reply = await app.inject({ method: 'POST', url: '/api/auth/signup', payload });
      const cookie = String(reply.headers['set-cookie']).split(';')[0]!;
      return { id: reply.json().user.id, name, cookie };
    };
    const setRole = (who: Person, role: string) =>
      call(admin, 'PATCH', `/admin/users/${who.id}`, { role });
    const store = async (content: Uint8Array) => {
      const headers = { cookie: ann.cookie, 'content-type': 'application/octet-stream' };
      await app.inject({ method: 'POST', url: '/api/blobs', headers, payload: Buffer.from(content) });
      return sha256(content);
    };
    const add = async (name = 'a.psd', content = makeFile()) => {
      const path = `/projects/${folder}/psds`;
      return (await call(ann, 'POST', path, { name, hash: await store(content) })).body as Psd;
    };
    const save = async (
      { id }: Psd,
      base: string,
      { who = ann, content = makeFile(), older = [] as string[] } = {},
    ) => {
      const change = { hash: await store(content), base, older };
      const { status, body } = await call(who, 'POST', `/psds/${id}/versions`, change);
      expect(status).toBe(200);
      return body as { version: Version; psd: Psd };
    };
    const versions = async ({ id }: Psd) =>
      (await call(ann, 'GET', `/psds/${id}/versions`)).body as Version[];
    const numbers = async (psd: Psd) => (await versions(psd)).map(({ number }) => number);
    /** A file of Ann with this many versions, the newest one first. */
    const history = async (count: number, name = 'a.psd') => {
      let psd = await add(name);
      for (let index = 1; index < count; index += 1) psd = (await save(psd, psd.hash)).psd;
      return { psd, all: await versions(psd) };
    };
    const at = (psd: Psd, version: Version) => `/psds/${psd.id}/versions/${version.id}/pick`;
    const pick = async (psd: Psd, version: Version, newest?: Version, who = lead) => {
      const newestId = (newest ?? (await versions(psd))[0]!).id;
      return call(who, 'POST', at(psd, version), { newestId });
    };
    const plan = async (psd: Psd, version: Version) => (await call(lead, 'GET', at(psd, version))).body;
    const state = async (psd: Psd) =>
      (await versions(psd)).map(({ number, isPicked, isCurrent, expiresAt }) =>
        [number, isCurrent && 'current', isPicked && 'picked', expiresAt && 'leaves'].filter(Boolean).join(' '),
      );
    /** The same library at another time, as if nobody had been there in between. */
    const libraryAt = (time: Date | string | number, keep = 20) =>
      new PsdLibrary({
        ...{ db, storage: app.storage, dataDir, editMinutes: 120 },
        versions: { keep, days: 90, pickDays: 3 },
        limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
        log: { error: () => undefined },
        now: () => new Date(time),
      });
    const afterwards = () => Date.now() + 3 * DAY_MS + 60_000;
    /** The names of all files that belong to this content, wherever they are. */
    const stored = async (hash: string) => {
      const names = bucket
        ? await bucket.keys()
        : (await readdir(dataDir, { recursive: true, withFileTypes: true }))
            .filter((entry) => entry.isFile())
            .map(({ parentPath, name }) => join(parentPath, name));
      return names.filter((name) => name.includes(hash));
    };
    const isNoted = async (hash: string) =>
      (await db.$count(psdUnusedContents, eq(psdUnusedContents.hash, hash))) > 0;
    /** No pictures are being made any more, also not of the earlier versions. */
    const ready = (psd: Psd) =>
      vi.waitFor(
        async () => expect((await call(ann, 'GET', `/psds/${psd.id}`)).body.status).toBe('ready'),
        { timeout: 20_000 },
      );
    const follow = async (who: Person, psd: Psd, hash: string, id: string = randomUUID()) => {
      const links = [{ id, psdId: psd.id, hash }];
      return (await call(who, 'POST', '/psds/links', { links })).body[0];
    };

    beforeAll(async () => {
      let url: string;
      ({ db, sql, url } = await openTestDatabase(`design_studio_picks_${driver}_test`));
      if (driver === 's3') bucket = await openTestBucket();
      const config = loadConfig({
        ...{ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir },
        ...(bucket && variablesOf(bucket.settings)),
      });
      app = await buildApp({ config, db, logStream: { write: () => undefined } });
      await app.ready();
      admin = await signup('Admin');
      lead = await signup('Lead');
      ann = await signup('Ann');
      ben = await signup('Ben');
    });
    afterAll(async () => {
      await app?.close();
      if (sql) await closeDatabase(sql);
      await bucket?.remove();
      rmSync(dataDir, { recursive: true, force: true });
    });
    beforeEach(async () => {
      // One after the other, because a cleanup of the app may still be using both. Truncating would
      // lock whole tables in another order than the app, which is still busy with the last files.
      await sql`DELETE FROM projects`;
      await sql`DELETE FROM psd_unused_contents`;
      await setRole(lead, 'lead');
      await setRole(ann, 'art');
      folder = (await call(ann, 'POST', '/projects', { name: 'Sự kiện' })).body.id;
    });

    describe('the current version', () => {
      it('stays, and everything that was there before it goes in three days', async () => {
        const { psd } = await history(3);
        const conflict = await save(psd, sha256(Buffer.from('other')));
        expect(conflict.version).toMatchObject({ number: 4, isConflict: true });
        const [, current] = await versions(psd);
        const start = Date.now();
        const { status, body } = await pick(psd, current!);
        expect(status).toBe(200);
        // Nothing about the file itself is different.
        expect(body.psd).toEqual((await call(ann, 'GET', `/psds/${psd.id}`)).body);
        expect(body.psd).toMatchObject({ version: 3, hash: psd.hash });
        expect(body.version).toMatchObject({ id: current!.id, isPicked: true });
        expect(await state(psd)).toEqual(['4 leaves', '3 current picked', '2 leaves', '1 leaves']);
        const [last, picked] = await versions(psd);
        expect(picked!.pickedBy).toMatchObject({ name: 'Lead' });
        expect(Date.parse(picked!.pickedAt!)).toBeGreaterThanOrEqual(start);
        const left = Date.parse(last!.expiresAt!) - Date.parse(picked!.pickedAt!);
        expect(Math.abs(left - 3 * DAY_MS)).toBeLessThan(1000);
      });

      it('is gone exactly when the time is over, and not a moment before', async () => {
        const { psd, all } = await history(2);
        await pick(psd, all[0]!);
        const end = Date.parse((await versions(psd))[1]!.expiresAt!);
        expect(await libraryAt(end - 1).versions.prune()).toBe(0);
        expect(await numbers(psd)).toEqual([2, 1]);
        expect(await libraryAt(end).versions.prune()).toBe(1);
        expect(await numbers(psd)).toEqual([2]);
        // Doing it again finds nothing.
        expect(await libraryAt(end).versions.prune()).toBe(0);
      });

      it('keeps what is saved after the pick', async () => {
        const { psd, all } = await history(2);
        await pick(psd, all[0]!);
        const { psd: later } = await save(psd, psd.hash);
        await save(later, later.hash);
        await libraryAt(afterwards()).versions.prune();
        expect(await state(psd)).toEqual(['4 current', '3', '2 picked']);
      });

      it('is never deleted, whatever is written about it', async () => {
        const { psd, all } = await history(1);
        await db
          .update(psdVersions)
          .set({ expiresAt: new Date(0) })
          .where(eq(psdVersions.id, all[0]!.id));
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([1]);
      });
    });

    describe('an older version', () => {
      it('comes back as a new one, which computers that follow the file get', async () => {
        const { psd, all: [third, second] } = await history(3);
        await ready(psd);
        await follow(ben, psd, psd.hash);
        const { body } = await pick(psd, second!);
        expect(body.psd).toMatchObject({ version: 4, hash: second!.hash });
        expect(body.version).toMatchObject({ number: 4, isPicked: true });
        const [newest] = await versions(psd);
        expect(newest).toMatchObject({ restoredFrom: 2, isCurrent: true, isPicked: true });
        expect(await state(psd)).toEqual(['4 current picked', '3 leaves', '2 leaves', '1 leaves']);
        const heard = await follow(ben, psd, third!.hash);
        expect(heard).toMatchObject({ isKnown: true, versionId: newest!.id, psd: { version: 4 } });
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([4]);
        // The content is the same as in the deleted one, so it stays.
        expect(await stored(second!.hash)).not.toEqual([]);
        expect(await stored(third!.hash)).toEqual([]);
      });

      it('with the content of the current one needs no new version', async () => {
        const { psd, all: [, first] } = await history(2);
        const base = { base: psd.hash };
        await call(ann, 'POST', `/psds/${psd.id}/versions/${first!.id}/restore`, base);
        await pick(psd, first!);
        expect(await state(psd)).toEqual(['3 current picked', '2 leaves', '1 leaves']);
      });
    });

    describe('somebody who saves at the same moment', () => {
      it.each(['the next version', 'a version in conflict'])('is never missed: %s', async (what) => {
        const { psd, all: [current, first] } = await history(2);
        const base = what === 'the next version' ? psd.hash : first!.hash;
        const { version } = await save(psd, base, { who: ben });
        for (const wanted of [current!, first!]) {
          const { status, body } = await pick(psd, wanted, current);
          expect([status, body.error]).toEqual([409, 'changed']);
        }
        expect((await versions(psd)).every(({ expiresAt, isPicked }) => !expiresAt && !isPicked)).toBe(true);
        // Asked again, it is part of the question.
        expect(await plan(psd, first!)).toMatchObject({
          newestId: version.id,
          newer: expect.arrayContaining([{ number: 3, author: { id: ben.id, name: 'Ben' } }]),
        });
        expect((await pick(psd, current!, version)).status).toBe(200);
      });

      it('comes before or after, but nothing unseen is ever scheduled', async () => {
        for (let round = 0; round < 5; round += 1) {
          const { psd, all } = await history(2);
          const hash = await store(makeFile());
          const [picked, saved] = await Promise.all([
            pick(psd, all[1]!, all[0]),
            call(ben, 'POST', `/psds/${psd.id}/versions`, { hash, base: psd.hash, older: [] }),
          ]);
          expect(saved.status).toBe(200);
          const mine = (await versions(psd)).find((version) => version.hash === hash)!;
          expect(mine.expiresAt).toBeNull();
          expect(picked.status).toBe(mine.number === 3 ? 409 : 200);
          await call(ann, 'DELETE', `/psds/${psd.id}`);
        }
      });

      it('two people who pick at once get one pick', async () => {
        const { psd, all: [, second, first] } = await history(3);
        const newest = (await versions(psd))[0]!;
        const answers = await Promise.all([
          pick(psd, first!, newest),
          pick(psd, second!, newest, admin),
        ]);
        expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
        expect((await versions(psd)).filter(({ isPicked }) => isPicked)).toHaveLength(1);
      });
    });

    describe('changing the mind', () => {
      it('gives what came since the last pick days of its own', async () => {
        const { psd, all } = await history(2);
        await pick(psd, all[0]!);
        const [, first] = await versions(psd);
        await db
          .update(psdVersions)
          .set({ expiresAt: new Date(Date.now() + DAY_MS) })
          .where(eq(psdVersions.id, first!.id));
        const { psd: third } = await save(psd, psd.hash);
        const { version: fourth } = await save(psd, third.hash);
        await pick(psd, fourth);
        expect(await state(psd)).toEqual(['4 current picked', '3 leaves', '2 leaves', '1 leaves']);
        await libraryAt(Date.now() + 1.5 * DAY_MS).versions.prune();
        expect(await numbers(psd)).toEqual([4, 3, 2]);
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([4]);
      });

      it('takes a version off the list by picking it, and keeps the others on it', async () => {
        const { psd, all: [second, first] } = await history(2);
        await pick(psd, second!);
        await pick(psd, first!);
        expect(await state(psd)).toEqual(['3 current picked', '2 leaves', '1 leaves']);
        expect((await versions(psd))[0]!.hash).toBe(first!.hash);
      });

      it('keeps everything when the pick is undone', async () => {
        const { psd, all } = await history(3);
        await pick(psd, all[0]!);
        expect((await call(lead, 'DELETE', `/psds/${psd.id}/pick`)).status).toBe(200);
        expect(await state(psd)).toEqual(['3 current', '2', '1']);
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([3, 2, 1]);
      });

      it('keeps the content of a version that an artist restores', async () => {
        const { psd, all: [second, first] } = await history(2);
        await pick(psd, second!);
        const path = `/psds/${psd.id}/versions/${first!.id}/restore`;
        expect((await call(ann, 'POST', path, { base: psd.hash })).status).toBe(200);
        expect(await state(psd)).toEqual(['3 current', '2 picked', '1 leaves']);
        await libraryAt(afterwards()).versions.prune();
        expect(await state(psd)).toEqual(['3 current', '2 picked']);
        const { body } = await call(ann, 'GET', `/psds/${psd.id}`);
        expect(body.hash).toBe(first!.hash);
        expect(await stored(first!.hash)).not.toEqual([]);
      });

      it('is refused when the role changed since the question was asked', async () => {
        const { psd, all } = await history(2);
        let answer: ReturnType<typeof pick> | undefined;
        await sql.begin(async (tx) => {
          await tx`UPDATE users SET role = 'art' WHERE id = ${lead.id}`;
          answer = pick(psd, all[0]!, all[0]);
          await vi.waitFor(async () => {
            const [{ waiting }] = await sql`
              SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'` as any;
            expect(waiting).toBe(1);
          });
        });
        const { status, body } = await answer!;
        expect([status, body.error]).toEqual([403, 'cannot_pick_versions']);
        expect(await state(psd)).toEqual(['2 current', '1']);
      });
    });

    describe('the question before a pick', () => {
      it('says how many go, how much that frees, and what is written about them', async () => {
        const { psd, all: [third, second, first] } = await history(3);
        const shared = await call(ann, 'POST', `/projects/${folder}/psds`, {
          ...{ name: 'copy.psd', hash: first!.hash },
        });
        expect(shared.status).toBe(201);
        const comment = (version: Version) =>
          call(lead, 'POST', `/psds/${psd.id}/versions/${version.id}/comments`, { body: 'Dark' });
        await comment(second!);
        await comment(third!);
        const { body: done } = await comment(first!);
        await call(ann, 'PATCH', `/psds/${psd.id}/comments/${done.id}`, { resolved: true });
        const { expiresAt, ...rest } = await plan(psd, third!);
        expect(rest).toEqual({
          ...{ newestId: third!.id, isRestored: false, count: 2, openComments: 1, newer: [] },
          freedBytes: second!.size,
        });
        expect(Math.abs(Date.parse(expiresAt) - Date.now() - 3 * DAY_MS)).toBeLessThan(5000);
        expect(await plan(psd, second!)).toMatchObject({
          ...{ isRestored: true, count: 3, openComments: 2, freedBytes: third!.size },
          newer: [{ number: 3, author: { id: ann.id, name: 'Ann' } }],
        });
      });

      it('has an answer for what makes no sense', async () => {
        const { psd, all: [version] } = await history(1);
        expect((await call(lead, 'POST', at(psd, version!), {})).status).toBe(409);
        const other = { ...version!, id: randomUUID() };
        expect((await pick(psd, other)).status).toBe(404);
        expect((await pick(await add('b.psd'), version!)).status).toBe(404);
        await call(ann, 'DELETE', `/psds/${psd.id}`);
        expect((await call(lead, 'POST', at(psd, version!), { newestId: version!.id })).status).toBe(404);
      });
    });

    describe('deleting', () => {
      it('takes comments that are not resolved along, but only after a pick', async () => {
        const { psd, all: [second, first] } = await history(2);
        const comments = `/psds/${psd.id}/versions/${first!.id}/comments`;
        await call(lead, 'POST', comments, { body: 'Dark' });
        await db.update(psdVersions).set({ createdAt: new Date(Date.now() - 200 * DAY_MS) });
        await libraryAt(Date.now()).versions.prune();
        expect(await numbers(psd)).toEqual([2, 1]);
        await pick(psd, second!);
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([2]);
        expect((await call(ann, 'GET', `/psds/${psd.id}/comments`)).body.threads).toEqual([]);
        expect((await call(ann, 'GET', '/psds/comments/notices')).body).toEqual([]);
      });

      it('keeps the usual limits for files where nobody picked, and never drops a pick', async () => {
        const { psd } = await history(4);
        const { psd: other, all: [version] } = await history(1, 'b.psd');
        await pick(other, version!);
        let { hash } = other;
        for (let index = 0; index < 3; index += 1) hash = (await save(other, hash)).psd.hash;
        await db.update(psdVersions).set({ createdAt: new Date(Date.now() - 2 * DAY_MS) });
        await libraryAt(Date.now(), 2).versions.prune();
        expect(await state(psd)).toEqual(['4 current', '3']);
        expect(await state(other)).toEqual(['4 current', '3', '1 picked']);
      });

      it('frees the space of the original and of everything made from it', async () => {
        const { psd, all: [second, first] } = await history(2);
        await ready(psd);
        const url = `/api/psds/${psd.id}/versions/${first!.id}/preview`;
        expect((await app.inject({ url, headers: { cookie: ann.cookie } })).statusCode).toBe(200);
        // The original, the manifest, two previews and the pictures of the layers.
        expect((await stored(first!.hash)).length).toBeGreaterThan(4);
        await pick(psd, second!);
        await libraryAt(afterwards()).versions.prune();
        expect(await stored(first!.hash)).toEqual([]);
        expect((await stored(second!.hash)).length).toBeGreaterThan(4);
      });

      it('leaves content that another file uses, also one that is deleted', async () => {
        const { psd, all: [second, first] } = await history(2);
        await ready(psd);
        const path = `/projects/${folder}/psds`;
        const copy = (await call(ann, 'POST', path, { name: 'copy.psd', hash: first!.hash })).body;
        await call(ann, 'DELETE', `/psds/${copy.id}`);
        await pick(psd, second!);
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([2]);
        expect(await stored(first!.hash)).not.toEqual([]);
        await libraryAt(Date.now()).purge(new Date(Date.now() + 1000));
        expect(await stored(first!.hash)).toEqual([]);
      });

      it.each(['before', 'after'])('goes on after an interruption %s the original was removed', async (when) => {
        const { psd, all: [second, first] } = await history(2);
        await ready(psd);
        await pick(psd, second!);
        const broken = libraryAt(afterwards());
        const remove = broken.storage.removeEverything.bind(broken.storage);
        broken.storage.removeEverything = async (hash) => {
          if (when === 'after') await remove(hash);
          else await broken.storage.objects.removeFolder(broken.storage.folder(hash));
          throw new Error('The power went out');
        };
        await expect(broken.versions.prune()).rejects.toThrow('The power went out');
        expect(await numbers(psd)).toEqual([2]);
        expect(await isNoted(first!.hash)).toBe(true);
        await libraryAt(afterwards()).versions.prune();
        expect(await stored(first!.hash)).toEqual([]);
        expect(await isNoted(first!.hash)).toBe(false);
        expect(await stored(second!.hash)).not.toEqual([]);
      });

      it('does not remove content that came back after an interruption', async () => {
        const [psd, content] = [await add(), makeFile()];
        const first = psd.hash;
        const { psd: second } = await save(psd, first, { content });
        await db.insert(psdUnusedContents).values({ hash: second.hash });
        await libraryAt(Date.now()).versions.prune();
        expect(await stored(second.hash)).not.toEqual([]);
        expect(await isNoted(second.hash)).toBe(false);
      });
    });

    it('also removes pictures that were still being made of a deleted version', async () => {
      const { finishDraft } = PsdStorage.prototype;
      let goOn = () => {};
      const isDeleted = new Promise<void>((resolve) => (goOn = resolve));
      const content = makeFile();
      const spy = vi.spyOn(PsdStorage.prototype, 'finishDraft');
      try {
        spy.mockImplementation(async function (this: PsdStorage, folder, hash) {
          if (hash === sha256(content)) await isDeleted;
          return finishDraft.call(this, folder, hash);
        });
        const psd = await add('a.psd', content);
        const isMade = () => expect(spy).toHaveBeenCalledWith(expect.anything(), psd.hash);
        await vi.waitFor(isMade, { timeout: 20_000 });
        const { version } = await save(psd, psd.hash);
        await pick(psd, version);
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([2]);
        goOn();
        await ready(psd);
        expect(await stored(psd.hash)).not.toEqual([]);
        await libraryAt(afterwards()).versions.prune();
        expect(await stored(psd.hash)).toEqual([]);
        expect(await stored(version.hash)).not.toEqual([]);
      } finally {
        goOn();
        spy.mockRestore();
      }
    });

    describe('a computer that was off for longer than that', () => {
      it('is known to have an old version, which is not in the way of deleting it', async () => {
        const { psd, all: [second, first] } = await history(2);
        await ready(psd);
        const id = randomUUID();
        await follow(ben, psd, first!.hash, id);
        await pick(psd, second!);
        await libraryAt(afterwards()).versions.prune();
        expect(await numbers(psd)).toEqual([2]);
        expect(await stored(first!.hash)).toEqual([]);
        // It has nothing of its own then, so it simply gets the current version.
        const heard = await follow(ben, psd, first!.hash, id);
        expect(heard).toMatchObject({ isKnown: true, versionId: second!.id });
        const files = [{ name: 'other name.psd', hash: first!.hash }];
        const [found] = (await call(ben, 'POST', '/psds/match', { files })).body;
        expect(found).toMatchObject([{ psdId: psd.id, isKnown: true }]);
        // What nobody ever had in the library is still something new.
        expect(await follow(ben, psd, 'a'.repeat(64), id)).toMatchObject({ isKnown: false });
      });

      it('keeps work that was done there as a conflict', async () => {
        const { psd, all: [second, first] } = await history(2);
        await pick(psd, second!);
        await libraryAt(afterwards()).versions.prune();
        const { version, psd: after } = await save(psd, first!.hash, { who: ben });
        expect(version).toMatchObject({ isConflict: true, isCurrent: false, expiresAt: null });
        expect(after.hash).toBe(second!.hash);
      });

      /** The app has written the second version over the first one, which is deleted by now. */
      const received = async () => {
        const psd = await add('a.psd', makeFile(0, 20));
        const { hash: first } = psd;
        const { psd: second, version } = await save(psd, first, { content: makeFile(0, 25) });
        await ready(psd);
        await follow(ben, psd, second.hash);
        await pick(psd, version);
        await libraryAt(afterwards()).versions.prune();
        expect(await stored(first)).toEqual([]);
        return { psd, first, second: second.hash };
      };
      it('goes on from the picked version without a question', async () => {
        const { psd, first, second } = await received();
        const work = { who: ben, content: makeFile(5, 25), older: [first] };
        expect((await save(psd, second, work)).version).toMatchObject({ isConflict: false });
      });
      it('is still asked when Photoshop had the deleted version open', async () => {
        const { psd, first, second } = await received();
        const work = { who: ben, content: makeFile(5, 20), older: [first] };
        expect((await save(psd, second, work)).version).toMatchObject({ isConflict: true });
      });
    });

    it('leaves pictures in design files that came from a deleted version', async () => {
      const psd = await add();
      await ready(psd);
      const manifest = await app.inject({
        ...{ url: `/api/psds/${psd.id}/manifest`, headers: { cookie: ann.cookie } },
      });
      const picture = manifest.json<PsdManifest>().children[0]!.picture!.hash;
      const kept = await call(ann, 'POST', `/psds/${psd.id}/pictures/keep`, { hashes: [picture] });
      expect(kept.body).toEqual({ missing: [] });
      const { version } = await save(psd, psd.hash);
      await pick(psd, version);
      await libraryAt(afterwards()).versions.prune();
      expect(await stored(psd.hash)).toEqual([]);
      const reply = await app.inject({
        ...{ url: `/api/blobs/${picture}`, headers: { cookie: ann.cookie } },
      });
      expect(reply.statusCode).toBe(200);
      expect(sha256(reply.rawPayload)).toBe(picture);
    });

    it('lists files with old versions that wait for a pick, the largest first', async () => {
      const waiting = async () => (await call(lead, 'GET', '/psds/reviews/waiting')).body;
      const { psd, all: [, second, first] } = await history(3);
      const small = await add('b.psd');
      const { psd: twice } = await save(small, small.hash);
      await add('alone.psd');
      expect(await waiting()).toEqual([
        expect.objectContaining({
          psd: expect.objectContaining({ id: psd.id, name: 'a.psd', hash: psd.hash }),
          ...{ folder: 'Sự kiện', versions: 2, bytes: first!.size + second!.size },
        }),
        expect.objectContaining({ psd: expect.objectContaining({ id: small.id }), versions: 1 }),
      ]);
      await pick(psd, (await versions(psd))[0]!);
      expect(await waiting()).toHaveLength(1);
      // The last pick and what came after it wait for the next one.
      const later = await save(psd, psd.hash);
      expect(await waiting()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ psd: expect.objectContaining({ id: psd.id }), versions: 1 }),
        ]),
      );
      await pick(psd, later.version);
      await call(ann, 'DELETE', `/psds/${twice.id}`);
      expect(await waiting()).toEqual([]);
    });
  });
});
