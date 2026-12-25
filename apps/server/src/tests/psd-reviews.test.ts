import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePsd } from '@design-studio/psd-io/samples';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { psdAssets, psdLayers, psdLinks, psdVersions, users } from '../db/schema.js';
import { blobKey } from '../modules/blobs/index.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import type { PsdThread } from '../modules/psd-library/reviews.js';
import { openTestDatabase } from './test-database.js';
import { hasMinio, openTestBucket, variablesOf, type TestBucket } from './test-storage.js';

const DAY_MS = 86_400_000;
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
let seed = 0;
/** Every file is a new one. */
const makeFile = () => {
  seed += 1;
  const paint = [seed % 256, seed >> 8, 30, 255] as const;
  const layer = { id: 1, name: 'Layer', left: 0, top: 0, right: 10, bottom: 10, paint };
  return makePsd(60, 20, [layer], { composite: paint });
};

type Person = { id: string; name: string; cookie: string };
type Psd = { id: string; hash: string; openComments: number };
type Version = {
  id: string;
  number: number;
  hash: string;
  openComments: number;
  resolvedComments: number;
};
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

vi.setConfig({ testTimeout: 30_000 });

describe.each(['local', 's3'] as const)('comments on versions, files in storage: %s', (driver) => {
  describe.skipIf(driver === 's3' && !hasMinio)('the library', () => {
    let app: DesignStudioApp;
    let db: Database;
    let sql: SqlClient;
    let bucket: TestBucket | undefined;
    let [admin, lead, ann, ben] = [] as unknown as [Person, Person, Person, Person];
    let folder = '';
    /** What `ben` may do in folders. */
    let roleOfBen: Role | null = 'editor';
    const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-reviews-'));

    const call = async (
      who: Person | undefined,
      method: Method,
      path: string,
      payload?: unknown,
    ) => {
      const reply = await app.inject({
        ...{ method, url: `/api${path}`, headers: who ? { cookie: who.cookie } : {} },
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
      return { status: reply.statusCode, body: reply.json() as any };
    };
    const signup = async (name: string): Promise<Person> => {
      const email = `${name.toLowerCase().replace(/\W/g, '')}@example.com`;
      const reply = await app.inject({
        ...{ method: 'POST', url: '/api/auth/signup' },
        payload: { email, name, password: 'password-1' },
      });
      const cookie = String(reply.headers['set-cookie']).split(';')[0]!;
      return { id: reply.json().user.id, name, cookie };
    };
    const change = (who: Person, what: object, by = admin) =>
      call(by, 'PATCH', `/admin/users/${who.id}`, what);
    const store = async (content: Uint8Array) => {
      const headers = { cookie: ann.cookie, 'content-type': 'application/octet-stream' };
      const payload = Buffer.from(content);
      await app.inject({ method: 'POST', url: '/api/blobs', headers, payload });
      return sha256(content);
    };
    const save = async (who: Person, { id }: Psd, base: string) => {
      const payload = { hash: await store(makeFile()), base, older: [] };
      const { status, body } = await call(who, 'POST', `/psds/${id}/versions`, payload);
      expect(status).toBe(200);
      return body as { version: Version; psd: Psd };
    };
    const versions = async ({ id }: Psd) =>
      (await call(ann, 'GET', `/psds/${id}/versions`)).body as Version[];
    /** A file of Ann with this many versions, the newest one first. */
    const history = async (count = 1, name = 'a.psd') => {
      const hash = await store(makeFile());
      const path = `/projects/${folder}/psds`;
      let psd = (await call(ann, 'POST', path, { name, hash })).body as Psd;
      for (let index = 1; index < count; index += 1) psd = (await save(ann, psd, psd.hash)).psd;
      return { psd, versions: await versions(psd) };
    };
    const start = (who: Person | undefined, psd: Psd, version: Version, body: unknown) =>
      call(who, 'POST', `/psds/${psd.id}/versions/${version.id}/comments`, body);
    const started = async (psd: Psd, version: Version, body = 'Too dark', more: object = {}) => {
      const reply = await start(lead, psd, version, { body, ...more });
      expect(reply.status).toBe(201);
      return reply.body as PsdThread;
    };
    const at = (psd: Psd, thread: { id: string }, rest = '') =>
      `/psds/${psd.id}/comments/${thread.id}${rest}`;
    const reply = (who: Person, psd: Psd, thread: PsdThread, body: string, mentions: string[] = []) =>
      call(who, 'POST', at(psd, thread, '/replies'), { body, mentions });
    const resolve = (who: Person, psd: Psd, thread: PsdThread, resolved = true) =>
      call(who, 'PATCH', at(psd, thread), { resolved });
    const threads = async (psd: Psd, who = ann) =>
      (await call(who, 'GET', `/psds/${psd.id}/comments`)).body.threads as PsdThread[];
    const news = async (who: Person) =>
      (await call(who, 'GET', '/psds/comments/notices')).body as {
        kind: string;
        threadId: string;
        text: string;
        read: boolean;
        resolved: boolean;
        actor: { name: string };
        version: { number: number };
        psd: { name: string };
      }[];
    const kinds = async (who: Person) => (await news(who)).map(({ kind }) => kind);
    const libraryWith = (keep: number, days = 90) =>
      new PsdLibrary({
        ...{ db, storage: app.storage, dataDir, versions: { keep, days, pickDays: 3 }, editMinutes: 120 },
        limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
        log: { error: () => undefined },
      });
    /** As if everything about this file had been saved earlier. */
    const age = ({ id }: Psd, days: number) =>
      db
        .update(psdVersions)
        .set({ createdAt: new Date(Date.now() - days * DAY_MS) })
        .where(eq(psdVersions.assetId, id));
    const isStored = async (hash: string) => {
      const reply = await app.inject({
        ...{ method: 'GET', url: `/api/blobs/${hash}`, headers: { cookie: ann.cookie } },
      });
      return reply.statusCode === 200;
    };

    beforeAll(async () => {
      let url: string;
      ({ db, sql, url } = await openTestDatabase(`design_studio_reviews_${driver}_test`));
      if (driver === 's3') bucket = await openTestBucket();
      const config = loadConfig({
        ...{ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir },
        ...(bucket && variablesOf(bucket.settings)),
      });
      app = await buildApp({
        ...{ config, db, logStream: { write: () => undefined } },
        roleFor: (user, project) => (user.name === 'Ben' ? roleOfBen : roleFor(user, project)),
      });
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
      roleOfBen = 'editor';
      await sql`TRUNCATE projects, psd_comment_notices CASCADE`;
      await sql`UPDATE users SET role = 'art', reviews_seen_at = NULL`;
      await change(lead, { role: 'lead' });
      folder = (await call(ann, 'POST', '/projects', { name: 'Sự kiện' })).body.id;
    });

    describe('comments', () => {
      it('belong to one version, at a place or about the whole picture', async () => {
        const { psd, versions: [second, first] } = await history(2);
        const pinned = await started(psd, first!, '  Too <b>dark</b>  ', { x: 0.25, y: 1 });
        const general = await started(psd, second!, 'Nice', { x: null, y: null });
        expect(pinned).toMatchObject({ versionId: first!.id, x: 0.25, y: 1, resolved: false });
        expect(pinned.comments).toMatchObject([{ body: 'Too <b>dark</b>', author: { name: 'Lead' } }]);
        expect(general).toMatchObject({ versionId: second!.id, x: null, y: null });
        expect(await threads(psd)).toEqual([pinned, general]);
      });

      it('come with the size of the pictures they have a place in', async () => {
        const { psd, versions } = await history(2);
        const [second, first] = versions as [Version, Version];
        const shown = async () =>
          (await call(ann, 'GET', `/psds/${psd.id}/comments`)).body.versions;
        const small = { width: 60, height: 20 };
        await started(psd, second);
        expect(await shown()).toEqual([
          { id: second.id, number: 2, isConflict: false, size: null },
          { id: first.id, number: 1, isConflict: false, size: null },
        ]);
        await started(psd, first, 'Here', { x: 0.5, y: 0.25 });
        await started(psd, first, 'There', { x: 0.5, y: 0.75 });
        expect(await shown()).toMatchObject([{ size: null }, { size: small }]);

        const wide = await store(makePsd(90, 20, [], { composite: [1, 2, 3, 255] }));
        const payload = { hash: wide, base: second.hash, older: [] };
        const saved = await call(ann, 'POST', `/psds/${psd.id}/versions`, payload);
        const third = saved.body.version as Version;
        await started(psd, third, 'There', { x: 0, y: 1 });
        const late = { hash: await store(makeFile()), base: first.hash, older: [] };
        await call(ben, 'POST', `/psds/${psd.id}/versions`, late);
        expect(await shown()).toMatchObject([
          { number: 4, isConflict: true, size: null },
          { number: 3, isConflict: false, size: { width: 90, height: 20 } },
          { number: 2, size: null },
          { number: 1, size: small },
        ]);
      });
      it('are there although the original of a version is missing', async () => {
        const { psd, versions } = await history(1);
        await started(psd, versions[0]!, 'Here', { x: 0.5, y: 0.25 });
        await app.storage.remove(blobKey(psd.hash));
        const { status, body } = await call(ann, 'GET', `/psds/${psd.id}/comments`);
        expect(status).toBe(200);
        expect(body.threads).toHaveLength(1);
        expect(body.versions).toMatchObject([{ number: 1, size: null }]);
      });
      it('cannot be started by everybody, but everybody can answer and resolve them', async () => {
        const { psd, versions: [version] } = await history();
        const refused = await start(ann, psd, version!, { body: 'Hello' });
        expect([refused.status, refused.body.error]).toEqual([403, 'cannot_start_comments']);
        expect((await start(undefined, psd, version!, { body: 'Hello' })).status).toBe(401);
        expect(await threads(psd)).toEqual([]);
        const thread = await started(psd, version!);
        expect((await reply(ben, psd, thread, 'Will do')).status).toBe(201);
        expect((await resolve(ann, psd, thread)).body).toMatchObject({
          ...{ resolved: true, resolvedBy: { name: 'Ann' } },
          comments: [{ body: 'Too dark' }, { body: 'Will do' }],
        });
        // Whoever was first stays the one who did it.
        expect((await resolve(ben, psd, thread)).body.resolvedBy.name).toBe('Ann');
        expect((await resolve(ben, psd, thread, false)).body).toMatchObject({
          ...{ resolved: false, resolvedBy: null },
        });
      });

      it('are only changed by who wrote them, or an admin', async () => {
        const { psd, versions: [version] } = await history();
        await change(lead, { role: 'dev' });
        const thread = await started(psd, version!);
        const answered = (await reply(ann, psd, thread, 'Done')).body as PsdThread;
        const [first, second] = answered.comments;
        const path = (comment: { id: string }) => at(psd, thread, `/replies/${comment.id}`);
        expect((await call(ann, 'PATCH', path(first!), { body: 'Fine' })).status).toBe(403);
        expect((await call(ann, 'DELETE', path(first!))).status).toBe(403);
        expect((await call(lead, 'DELETE', at(psd, thread))).status).toBe(403);
        const edited = await call(ann, 'PATCH', path(second!), { body: 'Almost done' });
        expect(edited.body.comments[1]).toMatchObject({ body: 'Almost done', editedAt: expect.any(String) });
        // Whoever may not start comments any more can still change what they wrote.
        await change(lead, { role: 'art' });
        expect((await call(lead, 'PATCH', path(first!), { body: 'Too bright' })).status).toBe(200);
        expect((await call(admin, 'DELETE', path(second!))).status).toBe(200);
        expect((await call(lead, 'DELETE', path(first!))).status).toBe(200);
        expect(await threads(psd)).toEqual([]);
      });

      it('stay under the name of who wrote them, whatever becomes of the account', async () => {
        const { psd, versions: [version] } = await history();
        const thread = await started(psd, version!);
        await change(lead, { role: 'art' });
        expect((await start(lead, psd, version!, { body: 'Again' })).status).toBe(403);
        await change(lead, { disabled: true });
        expect((await start(lead, psd, version!, { body: 'Again' })).status).toBe(401);
        expect(await threads(psd)).toEqual([thread]);
        expect(thread.comments[0]!.author.name).toBe('Lead');
        await change(lead, { disabled: false });
        const login = await app.inject({
          ...{ method: 'POST', url: '/api/auth/login' },
          payload: { email: 'lead@example.com', password: 'password-1' },
        });
        lead.cookie = String(login.headers['set-cookie']).split(';')[0]!;
      });

      it('refuse what makes no sense and change nothing', async () => {
        const { psd, versions: [version] } = await history();
        const thread = await started(psd, version!);
        const wrong = [
          ...[{}, { body: ' ' }, { body: 7 }, { body: 'a'.repeat(5001) }],
          ...[{ x: 0.5 }, { x: 1.01, y: 0 }, { x: 0, y: -0.01 }, { x: '0', y: '0' }].map((place) => ({
            ...{ body: 'Hello', ...place },
          })),
          { body: 'Hello', x: 0.5, y: null },
          { body: 'Hello', mentions: ['nobody'] },
        ];
        for (const body of wrong) expect((await start(lead, psd, version!, body)).status).toBe(400);
        for (const body of [{}, { resolved: 'yes' }])
          expect((await call(ann, 'PATCH', at(psd, thread), body)).status).toBe(400);
        expect((await reply(ann, psd, thread, ' ')).status).toBe(400);
        expect(await threads(psd)).toEqual([thread]);
      });

      it('are not found under another file, another version or a made up address', async () => {
        const { psd, versions: [version] } = await history();
        const other = await history(1, 'b.psd');
        const thread = await started(psd, version!);
        expect((await start(lead, other.psd, version!, { body: 'Hello' })).status).toBe(404);
        for (const id of [randomUUID(), 'nonsense']) {
          expect((await start(lead, psd, { ...version!, id }, { body: 'Hello' })).status).toBe(404);
          expect((await resolve(ann, psd, { ...thread, id })).status).toBe(404);
        }
        expect((await resolve(ann, other.psd, thread)).status).toBe(404);
        expect((await reply(ann, other.psd, thread, 'Hello')).status).toBe(404);
        expect((await call(lead, 'DELETE', at(other.psd, thread))).status).toBe(404);
        expect(await threads(psd)).toEqual([thread]);
      });

      it('follow what somebody may do in a folder', async () => {
        const { psd, versions: [version] } = await history();
        const thread = await started(psd, version!);
        await started(psd, version!, 'Look @Ben', { mentions: [ben.id] });
        roleOfBen = 'viewer';
        expect(await threads(psd, ben)).toHaveLength(2);
        expect((await reply(ben, psd, thread, 'Hello')).status).toBe(201);
        await change(ben, { role: 'lead' });
        roleOfBen = null;
        expect((await call(ben, 'GET', `/psds/${psd.id}/comments`)).status).toBe(403);
        expect((await start(ben, psd, version!, { body: 'Hello' })).status).toBe(403);
        expect((await reply(ben, psd, thread, 'Hello')).status).toBe(403);
        expect(await news(ben)).toEqual([]);
        expect((await call(ben, 'GET', '/psds/reviews')).body.versions).toEqual([]);
      });

      it('all arrive when many people write at once', async () => {
        const { psd, versions: [version] } = await history();
        const thread = await started(psd, version!);
        const people = [admin, lead, ann, ben];
        const replies = await Promise.all(
          Array.from({ length: 12 }, (_, index) => reply(people[index % 4]!, psd, thread, `${index}`)),
        );
        expect(replies.map(({ status }) => status)).toEqual(Array(12).fill(201));
        const [stored] = await threads(psd);
        expect(new Set(stored!.comments.map(({ body }) => body)).size).toBe(13);
        const times = stored!.comments.map(({ createdAt }) => String(createdAt));
        expect(times).toEqual([...times].sort());
      });

      it('count what is left to do for the file and for each version', async () => {
        const { psd, versions: [second, first] } = await history(2);
        const thread = await started(psd, first!);
        await started(psd, first!);
        await started(psd, second!);
        const counts = async () => ({
          file: (await call(ann, 'GET', `/psds/${psd.id}`)).body.openComments,
          listed: (await call(ann, 'GET', `/projects/${folder}/psds`)).body.psds[0].openComments,
          versions: (await versions(psd)).map(({ openComments }) => openComments),
          resolved: (await versions(psd)).map(({ resolvedComments }) => resolvedComments),
        });
        expect(await counts()).toEqual({ file: 3, listed: 3, versions: [1, 2], resolved: [0, 0] });
        await resolve(ann, psd, thread);
        expect(await counts()).toEqual({ file: 2, listed: 2, versions: [1, 1], resolved: [0, 1] });
        await resolve(ann, psd, thread, false);
        await call(lead, 'DELETE', at(psd, thread));
        expect(await counts()).toEqual({ file: 2, listed: 2, versions: [1, 1], resolved: [0, 0] });
      });
    });

    describe('news', () => {
      it('reach who saved the version, who took part and who is named, but never who wrote', async () => {
        const { psd } = await history();
        const { version } = await save(ben, psd, psd.hash);
        const thread = await started(psd, version, 'Too dark, ask @Admin', { mentions: [admin.id] });
        expect(await news(ben)).toMatchObject([
          {
            ...{ kind: 'comment', threadId: thread.id, text: 'Too dark, ask @Admin', read: false },
            ...{ actor: { name: 'Lead' }, version: { number: 2 }, psd: { name: 'a.psd' } },
          },
        ]);
        expect(await kinds(admin)).toEqual(['mention']);
        // Ann saved another version, which nobody has said anything about.
        expect(await kinds(ann)).toEqual([]);
        await reply(ann, psd, thread, 'I can do it');
        expect([await kinds(lead), await kinds(ben)]).toEqual([['reply'], ['reply', 'comment']]);
        await reply(ben, psd, thread, 'Thank you @Ann', [ann.id]);
        expect(await kinds(ann)).toEqual(['mention']);
        expect(await kinds(ben)).toEqual(['reply', 'comment']);
      });

      it('do not reach somebody about their own version, nor about what others save', async () => {
        const { psd } = await history();
        const { version } = await save(lead, psd, psd.hash);
        await started(psd, version, 'Note to @Lead', { mentions: [lead.id] });
        await save(ann, psd, version.hash);
        expect(await news(lead)).toEqual([]);
        expect((await call(lead, 'GET', '/psds/notices')).body).toEqual([]);
      });

      it('are read one thread at a time or all together', async () => {
        const { psd, versions: [version] } = await history();
        const threads = [await started(psd, version!, 'One'), await started(psd, version!, 'Two')];
        const unread = async () => (await news(ann)).filter(({ read }) => !read).map(({ text }) => text);
        expect(await unread()).toEqual(['Two', 'One']);
        const resolved = async () => (await news(ann)).map((notice) => notice.resolved);
        await resolve(ann, psd, threads[0]!);
        expect(await resolved()).toEqual([false, true]);
        await resolve(ann, psd, threads[0]!, false);
        expect(await resolved()).toEqual([false, false]);
        await call(ann, 'POST', '/psds/comments/notices/read', { threadId: threads[1]!.id });
        expect(await unread()).toEqual(['One']);
        await call(ann, 'POST', '/psds/comments/notices/read');
        expect(await unread()).toEqual([]);
        expect((await call(ann, 'POST', '/psds/comments/notices/read', { threadId: 'x' })).status).toBe(400);
      });
    });

    describe('files', () => {
      it('stay exactly as they are, and no computer is told to look at them', async () => {
        const { psd, versions: [, first] } = await history(2);
        await vi.waitFor(
          async () =>
            expect((await call(ann, 'GET', `/psds/${psd.id}`)).body.status).toBe('ready'),
          { timeout: 20_000 },
        );
        const link = { id: randomUUID(), psdId: psd.id, hash: psd.hash };
        await call(ben, 'POST', '/psds/links', { links: [link] });
        const everything = async () => {
          const all = await versions(psd);
          const contents = await Promise.all(
            all.map(async ({ id }) => {
              const url = `/api/psds/${psd.id}/versions/${id}/original`;
              const reply = await app.inject({ method: 'GET', url, headers: { cookie: ann.cookie } });
              return sha256(reply.rawPayload);
            }),
          );
          return {
            contents,
            assets: await db.select().from(psdAssets),
            versions: await db.select().from(psdVersions).orderBy(psdVersions.number),
            layers: await db.select().from(psdLayers),
            links: await db.select().from(psdLinks),
          };
        };
        const before = await everything();
        expect(before.contents).toEqual((await versions(psd)).map(({ hash }) => hash));

        await app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined);
        const { port } = app.server.address() as AddressInfo;
        const heard: object[] = [];
        const socket = new WebSocket(`ws://127.0.0.1:${port}/api/psds/events`, {
          headers: { cookie: ben.cookie, origin: `http://127.0.0.1:${port}` },
        });
        socket.on('message', (data) => heard.push(JSON.parse(String(data))));
        await vi.waitFor(() => expect(heard).toEqual([{ ready: true }]));

        const thread = await started(psd, first!, 'Too dark', { x: 0.5, y: 0.5 });
        const answered = (await reply(ben, psd, thread, 'Really?')).body as PsdThread;
        const path = at(psd, thread, `/replies/${answered.comments[1]!.id}`);
        await call(ben, 'PATCH', path, { body: 'All right' });
        await resolve(ann, psd, thread);
        await resolve(ann, psd, thread, false);
        await call(ben, 'DELETE', path);
        await call(lead, 'DELETE', at(psd, thread));
        await started(psd, first!);

        // Every message says that it is only about comments.
        const message = { projectId: folder, comments: true };
        await vi.waitFor(() => expect(heard).toEqual([{ ready: true }, ...Array(8).fill(message)]));
        socket.close();
        expect(await everything()).toEqual(before);
      });

      it('keep their comments when they are deleted and brought back', async () => {
        const { psd, versions: [version] } = await history();
        const thread = await started(psd, version!);
        await call(ann, 'DELETE', `/psds/${psd.id}`);
        expect((await call(ann, 'GET', `/psds/${psd.id}/comments`)).status).toBe(404);
        expect((await start(lead, psd, version!, { body: 'Hello' })).status).toBe(404);
        expect(await news(ann)).toEqual([]);
        expect((await call(lead, 'GET', '/psds/reviews')).body.versions).toEqual([]);
        await call(ann, 'POST', `/psds/${psd.id}/restore`);
        expect(await threads(psd)).toEqual([thread]);
        expect(await kinds(ann)).toEqual(['comment']);
      });

      it('have comments on versions that were in conflict or brought back', async () => {
        const { psd, versions: [first] } = await history();
        await save(ann, psd, psd.hash);
        const late = await save(ben, psd, psd.hash);
        const onLate = await started(psd, late.version, 'Which one?');
        const onFirst = await started(psd, first!, 'Better');
        const { hash: base } = late.psd;
        const restored = await call(lead, 'POST', `/psds/${psd.id}/versions/${first!.id}/restore`, { base });
        expect(restored.body.hash).toBe(first!.hash);
        const [newest, ...others] = await versions(psd);
        const onNewest = await started(psd, newest!, 'Go on from here');
        expect((await threads(psd)).map(({ versionId }) => versionId)).toEqual(
          [onLate, onFirst, onNewest].map(({ versionId }) => versionId),
        );
        expect(newest!.id).not.toBe(first!.id);
        expect(others.map(({ openComments }) => openComments)).toEqual([1, 0, 1]);
      });
    });

    describe('cleaning up', () => {
      const numbers = async (psd: Psd) => (await versions(psd)).map(({ number }) => number);

      it('keeps a version until its comments are resolved, and then takes them along', async () => {
        const { psd, versions: [, , second, first] } = await history(4);
        const [a, b] = [await started(psd, first!), await started(psd, first!)];
        await resolve(ann, psd, await started(psd, second!));
        await age(psd, 200);
        await libraryWith(1).versions.prune();
        expect(await numbers(psd)).toEqual([4, 1]);
        expect(await isStored(first!.hash)).toBe(true);
        expect(await isStored(second!.hash)).toBe(false);
        expect(await threads(psd)).toHaveLength(2);
        await resolve(ann, psd, a);
        await libraryWith(1).versions.prune();
        expect(await numbers(psd)).toEqual([4, 1]);
        await resolve(ann, psd, b);
        await libraryWith(1).versions.prune();
        expect(await numbers(psd)).toEqual([4]);
        expect(await isStored(first!.hash)).toBe(false);
        expect(await threads(psd)).toEqual([]);
        expect(await news(ann)).toEqual([]);
      });

      it.each(['new', 'opened again'])('waits for a comment that is %s just now', async (which) => {
        const { psd, versions: [, first] } = await history(2);
        const thread = await started(psd, first!);
        if (which === 'new') await call(lead, 'DELETE', at(psd, thread));
        else await resolve(ann, psd, thread);
        await age(psd, 200);
        let cleaning: Promise<number> | undefined;
        await sql.begin(async (tx) => {
          await tx`SELECT id FROM psd_versions WHERE id = ${first!.id} FOR KEY SHARE`;
          if (which === 'new')
            await tx`INSERT INTO psd_comment_threads (version_id) VALUES (${first!.id})`;
          else await tx`UPDATE psd_comment_threads SET resolved_at = NULL WHERE id = ${thread.id}`;
          cleaning = libraryWith(1).versions.prune();
          await vi.waitFor(async () => {
            const [{ waiting }] = await sql`
              SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'` as any;
            expect(waiting).toBe(1);
          });
        });
        expect(await cleaning).toBe(0);
        expect(await numbers(psd)).toEqual([2, 1]);
      });

      it('says so when a version goes away while somebody comments on it', async () => {
        const { psd, versions: [, first] } = await history(2);
        const thread = await started(psd, first!);
        let answers: Promise<{ status: number }[]> | undefined;
        await sql.begin(async (tx) => {
          await tx`DELETE FROM psd_versions WHERE id = ${first!.id}`;
          answers = Promise.all([
            start(lead, psd, first!, { body: 'Hello' }),
            reply(ann, psd, thread, 'Hello'),
            resolve(ann, psd, thread),
          ]);
          await vi.waitFor(async () => {
            const [{ waiting }] = await sql`
              SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'` as any;
            expect(waiting).toBe(3);
          });
        });
        expect((await answers!).map(({ status }) => status)).toEqual([404, 404, 404]);
      });

      it('takes everything along with a file that is deleted for good', async () => {
        const { psd, versions: [version] } = await history();
        await started(psd, version!);
        // Files are read one after the other, so nothing is being made of earlier ones any more.
        await vi.waitFor(
          async () =>
            expect((await call(ann, 'GET', `/psds/${psd.id}`)).body.status).toBe('ready'),
          { timeout: 20_000 },
        );
        await libraryWith(1).versions.removeUnused();
        await call(ann, 'DELETE', `/psds/${psd.id}`);
        expect(await libraryWith(1).purge(new Date(Date.now() + 1000))).toEqual({ entries: 1, originals: 1 });
        const [{ left }] = await sql`SELECT count(*)::int AS left FROM psd_comment_threads` as any;
        expect(left).toBe(0);
      });
    });

    describe('the list of what was saved lately', () => {
      const list = async (query = '', who = lead) => call(who, 'GET', `/psds/reviews${query}`);

      it('shows what was saved in all folders, the latest first', async () => {
        const { psd, versions: [first] } = await history();
        const other = (await call(ann, 'POST', '/projects', { name: 'Heroes' })).body.id as string;
        const hash = await store(makeFile());
        await call(ben, 'POST', `/projects/${other}/psds`, { name: 'b.psd', hash });
        await save(ben, psd, psd.hash);
        await started(psd, first!);
        const { body } = await list();
        expect(body).toMatchObject({ hasMore: false, seenAt: null });
        expect(body.versions).toMatchObject([
          {
            ...{ number: 2, isCurrent: true, openComments: 0, folder: 'Sự kiện' },
            ...{ author: { name: 'Ben' }, psd: { id: psd.id, name: 'a.psd', projectId: folder } },
          },
          { number: 1, folder: 'Heroes', author: { name: 'Ben' }, psd: { name: 'b.psd' } },
          { number: 1, isCurrent: false, openComments: 1, author: { name: 'Ann' } },
        ]);
        expect((await list('?open=1')).body.versions).toMatchObject([{ id: first!.id }]);
        expect((await list('?limit=2')).body).toMatchObject({ hasMore: true, versions: [{}, {}] });
        expect((await list('?limit=3')).body.hasMore).toBe(false);
        await call(ann, 'DELETE', `/projects/${other}`);
        expect((await list()).body.versions).toHaveLength(2);
      });

      it('is only for those who look through it, and only while they do', async () => {
        const seen = { until: new Date().toISOString() };
        for (const [who, status] of [[undefined, 401], [ann, 403], [admin, 200], [lead, 200]] as const) {
          expect((await call(who, 'GET', '/psds/reviews')).status).toBe(status);
          expect((await call(who, 'POST', '/psds/reviews/seen', seen)).status).toBe(status);
        }
        await change(lead, { role: 'dev' });
        expect((await list()).status).toBe(403);
      });

      it('remembers for each person what they have seen, and never goes back', async () => {
        await change(ann, { role: 'boss' });
        const seen = async (until: unknown) => (await call(lead, 'POST', '/psds/reviews/seen', { until })).status;
        const seenAt = async (who = lead) => (await list('', who)).body.seenAt as string | null;
        const [early, late] = ['2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z'];
        expect(await seen(late)).toBe(200);
        expect(await seen(early)).toBe(200);
        expect([await seenAt(), await seenAt(ann)]).toEqual([late, null]);
        // Whatever a wrong clock says, nothing that comes later counts as seen.
        await seen('2199-01-01T00:00:00.000Z');
        expect(Date.parse((await seenAt())!)).toBeLessThanOrEqual(Date.now());
        for (const nonsense of [undefined, 'yesterday', 7]) expect(await seen(nonsense)).toBe(400);
        for (const query of ['?limit=0', '?limit=x', '?limit=9999', '?open=maybe'])
          expect((await list(query)).status).toBe(400);
      });
    });

    it('tells a page that is open when somebody gets another role or is locked out', async () => {
      await app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined);
      const { port } = app.server.address() as AddressInfo;
      const listen = (who: Person) => {
        const news: { heard: object[]; code?: number } = { heard: [] };
        const socket = new WebSocket(`ws://127.0.0.1:${port}/api/psds/events`, {
          headers: { cookie: who.cookie, origin: `http://127.0.0.1:${port}` },
        });
        socket.on('message', (data) => news.heard.push(JSON.parse(String(data))));
        socket.on('close', (code) => (news.code = code));
        return news;
      };
      const eve = await signup(`Eve ${driver}`);
      const [hers, his] = [listen(eve), listen(ben)];
      await vi.waitFor(() => expect([hers.heard, his.heard]).toEqual([[{ ready: true }], [{ ready: true }]]));
      await change(eve, { role: 'dev' });
      await vi.waitFor(() => expect(hers.heard).toEqual([{ ready: true }, { account: true }]));
      await change(eve, { disabled: true });
      await vi.waitFor(() => expect(hers.code).toBe(1008));
      expect(his).toEqual({ heard: [{ ready: true }] });
      await db.delete(users).where(eq(users.id, eve.id));
    });
  });
});
