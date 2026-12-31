import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePsd } from '@design-studio/psd-io/samples';
import { eq, sql as query } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { projects, psdAssets } from '../db/schema.js';
import { MAX_DEPTH } from '../modules/projects/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { LocalStorage } from '../storage/index.js';
import { emptyTables, openTestDatabase } from './test-database.js';

// Files are processed one after the other, which takes long when the computer is busy.
vi.setConfig({ testTimeout: 30_000 });
const POLL = { timeout: 15_000, interval: 25 };

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Named = { id: string; name: string };
type Summary = Named & {
  parentId: string | null;
  count: number;
  folderCount: number;
  covers: { id: string }[];
};
type Content = { path: Named[]; folders: Summary[]; below: string[]; psds: Named[] };
type Reply = { status: number; body: any };

let seed = 0;
const makeFile = () => {
  seed += 1;
  const paint = [seed % 256, seed >> 8, 60, 255] as const;
  const layer = { name: 'Layer', left: 0, top: 0, right: 8, bottom: 8, paint };
  return Buffer.from(makePsd(16, 8, [layer], { composite: paint }));
};

let app: DesignStudioApp;
let db: Database;
let sql: SqlClient;
let ann = '';
let ben = '';
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-subfolders-'));

async function call(method: Method, path: string, payload?: object, cookie = ann): Promise<Reply> {
  const isContent = Buffer.isBuffer(payload);
  const headers = { cookie, ...(isContent && { 'content-type': 'application/octet-stream' }) };
  const reply = await app.inject({
    ...{ method, url: `/api${path}`, headers },
    ...(payload && { payload }),
  });
  const isJson = String(reply.headers['content-type']).includes('json');
  return { status: reply.statusCode, body: isJson ? reply.json() : undefined };
}
async function made<T = any>(answer: Promise<Reply>): Promise<T> {
  const { status, body } = await answer;
  expect(status, JSON.stringify(body)).toBeLessThan(300);
  return body;
}
async function signup(name: string): Promise<string> {
  const payload = { email: `${name}@example.com`, name, password: 'password-1' };
  const reply = await app.inject({ method: 'POST', url: '/api/auth/signup', payload });
  return String(reply.headers['set-cookie']).split(';')[0]!;
}
const folderIn = async (parent: string | undefined, name = 'Folder') =>
  (await made<Named>(call('POST', parent ? `/projects/${parent}/folders` : '/projects', { name }))).id;
const store = async (content = makeFile()) =>
  (await made(call('POST', '/blobs', content))).hash as string;
const add = async (folder: string, name = `${randomUUID()}.psd`, content = makeFile()) =>
  made<Named & { hash: string }>(
    call('POST', `/projects/${folder}/psds`, { name, hash: await store(content) }),
  );
const ready = async <T extends Named>(file: T): Promise<T> => {
  await expect.poll(async () => (await call('GET', `/psds/${file.id}`)).body.status, POLL).toBe('ready');
  return file;
};
const look = async (folder: string) => made<Content>(call('GET', `/projects/${folder}/psds`));
const statusOf = async (folder: string) => (await call('GET', `/projects/${folder}/psds`)).status;
const names = (list: readonly Named[]) => list.map(({ name }) => name).sort();
const move = (ids: string[], folder: string, onConflict?: string, cookie = ann) =>
  call('POST', `/projects/${folder}/moved`, { ids, onConflict }, cookie);
const all = async () => made<Summary[]>(call('GET', '/projects'));
const library = () =>
  new PsdLibrary({
    ...{ db, storage: new LocalStorage(dataDir), dataDir, editMinutes: 120 },
    ...{ versions: { keep: 20, days: 90, pickDays: 3 }, log: { error: () => undefined } },
    limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
  });

beforeAll(async () => {
  let url: string;
  ({ db, sql, url } = await openTestDatabase('design_studio_subfolders_test'));
  const config = loadConfig({
    ...{ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir },
    PLUGIN_KEY_SECRET: '0123456789abcdef'.repeat(4),
  });
  app = await buildApp({ config, db, logStream: { write: () => undefined } });
  await app.ready();
  ann = await signup('ann');
  ben = await signup('ben');
});
afterAll(async () => {
  await app?.close();
  if (sql) await closeDatabase(sql);
  rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(() => emptyTables(sql, 'projects'));

describe('a folder in a folder', () => {
  it('is listed in the one around it, with the way to it', async () => {
    const top = await folderIn(undefined, 'Game');
    const inside = await folderIn(top, ' Màn chờ ');
    const deep = await folderIn(inside, 'Icons');
    await add(inside, 'a.psd');
    expect(await look(top)).toMatchObject({
      path: [],
      folders: [{ id: inside, name: 'Màn chờ', parentId: top }],
      psds: [],
    });
    expect((await look(top)).below.sort()).toEqual([inside, deep].sort());
    expect((await look(deep)).path).toEqual([
      { id: top, name: 'Game' },
      { id: inside, name: 'Màn chờ' },
    ]);
    const parents = (await all()).map(({ id, parentId }) => [id, parentId]);
    expect(new Map(parents as [string, string | null][])).toEqual(
      new Map([[top, null], [inside, top], [deep, inside]]),
    );
  });

  it('counts for the folders around it, and gives them pictures', async () => {
    const top = await folderIn(undefined);
    const inside = await folderIn(top);
    const deep = await folderIn(inside);
    const gone = await folderIn(top);
    const [old, latest] = [await ready(await add(inside)), await ready(await add(deep))];
    await add(gone);
    await made(call('DELETE', `/projects/${gone}`));
    const summary = (await all()).find(({ id }) => id === top)!;
    expect(summary).toMatchObject({ count: 2, folderCount: 2 });
    expect(summary.covers.map(({ id }) => id)).toEqual([latest.id, old.id]);
    expect((await look(top)).folders).toMatchObject([{ id: inside, count: 2, folderCount: 1 }]);
  });

  it(`can be up to ${MAX_DEPTH} levels deep`, async () => {
    let folder = await folderIn(undefined);
    for (let depth = 2; depth <= MAX_DEPTH; depth += 1) folder = await folderIn(folder);
    const refused = await call('POST', `/projects/${folder}/folders`, { name: 'Too deep' });
    expect(refused).toMatchObject({
      status: 409,
      body: { error: 'too_deep', message: 'Folders can be up to 8 levels deep.' },
    });
    expect((await look(folder)).folders).toEqual([]);
  });

  it('can be renamed like any other', async () => {
    const top = await folderIn(undefined);
    const inside = await folderIn(top, 'Old');
    await made(call('PATCH', `/projects/${inside}`, { name: 'New' }));
    expect(names((await look(top)).folders)).toEqual(['New']);
  });
});

describe('deleting a folder', () => {
  it('hides everything in it at every depth, wherever somebody asks for it', async () => {
    const top = await folderIn(undefined);
    const inside = await folderIn(top);
    const deep = await folderIn(inside);
    const file = await ready(await add(deep, 'a.psd'));
    const [version] = await made<{ id: string }[]>(call('GET', `/psds/${file.id}/versions`));
    const saved = await store();
    const old = { hash: saved, base: file.hash, older: [] };
    await made(call('POST', `/psds/${file.id}/versions`, old, ben));
    await ready(file);
    const thread = await made(
      call('POST', `/psds/${file.id}/versions/${version!.id}/comments`, { body: 'Hello' }),
    );
    const linkId = randomUUID();
    const links = { links: [{ id: linkId, psdId: file.id, hash: file.hash }] };
    await made(call('POST', '/psds/links', links));
    await made(call('POST', `/psds/${file.id}/versions`, { ...old, hash: await store(), base: saved }, ben));
    await ready(file);
    await made(
      call('POST', `/psds/${file.id}/comments/${thread.id}/replies`, { body: 'Yes' }, ben),
    );
    const design = await made(call('POST', `/psds/${file.id}/design`));
    await sql`INSERT INTO plane_links (code, psd_id, task_id, task_key, task_name, workspace_id)
      VALUES ('abc123', ${file.id}, 't', 'EX-1', 'Task', 'w') ON CONFLICT DO NOTHING`;

    const lists = {
      folders: async () => (await all()).length,
      files: async () => (await made<Named[]>(call('GET', '/psds'))).length,
      links: async () => (await made(call('POST', '/psds/links', links))).length,
      followed: async () => (await made(call('GET', '/psds/links'))).length,
      matches: async () =>
        (await made(call('POST', '/psds/match', { files: [{ name: 'a.psd', hash: file.hash }] })))[0]
          .length,
      notices: async () => (await made(call('GET', '/psds/notices'))).length,
      'comment notices': async () => (await made(call('GET', '/psds/comments/notices'))).length,
      reviews: async () => (await made(call('GET', '/psds/reviews'))).versions.length,
      waiting: async () => (await made(call('GET', '/psds/reviews/waiting'))).length,
    };
    const counts = async () =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(lists).map(async ([name, count]) => [name, await count()] as const),
        ),
      );
    const before = await counts();
    for (const [name, count] of Object.entries(before)) expect(count, name).toBeGreaterThan(0);

    /** Every address of the library that names a file or a folder. */
    const known = app.routes
      .filter(({ method, url }) => !['HEAD', 'OPTIONS'].includes(method) && /:(psdId|projectId)/.test(url))
      .filter(({ url }) => /^\/api\/(projects|psds)\//.test(url));
    expect(known.length).toBeGreaterThan(30);
    const ask = ({ method, url }: { method: string; url: string }) =>
      call(
        method as Method,
        url
          .replace('/api', '')
          .replace(':psdId', file.id)
          .replace(':projectId', inside)
          .replace(':versionId', version!.id)
          .replace(':threadId', thread.id)
          .replace(':commentId', thread.comments[0].id)
          .replace(/:\w+/g, randomUUID()),
        method === 'GET' ? undefined : {},
      );
    const designState = () => call('GET', `/files/${design.fileId}/psd`);
    expect((await designState()).body.design.psd.isGone).toBe(false);
    expect((await call('GET', '/short-links/abc123')).status).toBe(200);

    await made(call('DELETE', `/projects/${top}`));
    for (const route of known)
      expect([`${route.method} ${route.url}`, (await ask(route)).status]).toEqual([
        `${route.method} ${route.url}`,
        404,
      ]);
    expect(Object.values(await counts())).toEqual(Object.keys(before).map(() => 0));
    expect((await designState()).body.design.psd.isGone).toBe(true);
    expect((await call('GET', '/short-links/abc123')).status).toBe(410);
    expect(await statusOf(deep)).toBe(404);

    await made(call('POST', `/projects/${top}/restore`));
    expect(await counts()).toEqual(before);
    expect(names((await look(deep)).psds)).toEqual(['a.psd']);
    expect((await designState()).body.design.psd.isGone).toBe(false);
    expect((await call('GET', '/short-links/abc123')).status).toBe(200);
  });

  it('leaves deleted files out of the list of all files, which has every depth', async () => {
    const top = await folderIn(undefined);
    const deep = await folderIn(await folderIn(top));
    const gone = await add(top, 'gone.psd');
    await add(top, 'top.psd');
    await add(deep, 'Bang hội.psd'.normalize('NFD'));
    await made(call('DELETE', `/psds/${gone.id}`));
    expect(await made(call('GET', '/psds'))).toMatchObject([
      { name: 'Bang hội.psd', projectId: deep },
      { name: 'top.psd', projectId: top },
    ]);
  });

  it('leaves what was deleted before deleted when it comes back', async () => {
    const top = await folderIn(undefined);
    const [kept, dropped] = [await folderIn(top, 'Kept'), await folderIn(top, 'Dropped')];
    const [stays, goes] = [await add(kept, 'stays.psd'), await add(kept, 'goes.psd')];
    await add(dropped);
    await made(call('DELETE', `/psds/${goes.id}`));
    await made(call('DELETE', `/projects/${dropped}`));
    await made(call('DELETE', `/projects/${top}`));
    await made(call('POST', `/projects/${top}/restore`));
    expect(names((await look(top)).folders)).toEqual(['Kept']);
    expect((await look(kept)).psds.map(({ id }) => id)).toEqual([stays.id]);
    // Both can still be brought back on their own.
    await made(call('POST', `/projects/${dropped}/restore`));
    await made(call('POST', `/psds/${goes.id}/restore`));
    expect(names((await look(top)).folders)).toEqual(['Dropped', 'Kept']);
    expect(names((await look(kept)).psds)).toEqual(['goes.psd', 'stays.psd']);
  });

  it('keeps what is in it from coming back alone, and says why', async () => {
    const top = await folderIn(undefined);
    const inside = await folderIn(top);
    const file = await add(inside);
    await made(call('DELETE', `/psds/${file.id}`));
    await made(call('DELETE', `/projects/${inside}`));
    await made(call('DELETE', `/projects/${top}`));
    const message = 'The folder it was in is deleted, so it cannot come back.';
    for (const path of [`/projects/${inside}`, `/psds/${file.id}`])
      expect(await call('POST', `${path}/restore`)).toEqual({
        status: 404,
        body: { error: 'folder_gone', message },
      });
    await made(call('POST', `/projects/${top}/restore`));
    expect(await statusOf(inside)).toBe(404);
    await made(call('POST', `/projects/${inside}/restore`));
    expect((await look(inside)).psds).toEqual([]);
  });

  it('stops the queue and saves that are still on their way', async () => {
    const top = await folderIn(undefined);
    const inside = await folderIn(top);
    const known = await ready(await add(inside));
    await made(call('DELETE', `/projects/${top}`));
    const [waiting] = await db
      .insert(psdAssets)
      .values({ projectId: inside, name: 'waiting.psd', hash: known.hash, size: 1 })
      .returning();
    const [asset] = await db.select().from(psdAssets).where(eq(psdAssets.id, known.id));
    const working = library();
    working.queue.wake();
    await working.queue.idle();
    const [same] = await db.select().from(psdAssets).where(eq(psdAssets.id, waiting!.id));
    expect(same!.status).toBe('queued');

    // The request had found the file and its folder before they went.
    const [user] = await sql`SELECT id FROM users WHERE name = 'ann'`;
    const hash = await store();
    const file = { hash, size: 1, userId: user!.id as string };
    expect(await working.addVersion(asset!, { ...file, source: 'computer' })).toBeUndefined();
    await expect(working.add({ ...file, projectId: inside, name: 'late.psd' })).rejects.toThrow(
      'The folder was deleted in the meantime.',
    );
    expect(await db.$count(psdAssets, eq(psdAssets.name, 'late.psd'))).toBe(0);
  });

  it('ends an upload that was to replace a file in it', async () => {
    const top = await folderIn(undefined);
    const inside = await folderIn(top);
    await add(inside, 'a.psd');
    const [user] = await sql`SELECT id FROM users WHERE name = 'ann'`;
    const file = { name: 'a.psd', hash: await store(), size: 1, userId: user!.id as string };
    // The request had found the folder before it went.
    for (const gone of [top, inside]) {
      await made(call('DELETE', `/projects/${gone}`));
      await expect(library().add({ ...file, projectId: inside }, 'replace')).rejects.toThrow(
        'The folder was deleted in the meantime.',
      );
      await made(call('POST', `/projects/${gone}/restore`));
    }
    const { psds } = await look(inside);
    expect(names(psds)).toEqual(['a.psd']);
    expect(await made(call('GET', `/psds/${psds[0]!.id}/versions`))).toHaveLength(1);
  });

  it('is for good after a while, with everything in it and nothing else', async () => {
    const [top, other] = [await folderIn(undefined), await folderIn(undefined)];
    const deep = await folderIn(await folderIn(top));
    const [file, kept] = [await add(deep), await add(other)];
    await made(call('DELETE', `/projects/${top}`));
    const isStored = (hash: string) => existsSync(join(dataDir, 'blobs', hash));
    expect((await library().purge(new Date(Date.now() - 60_000))).entries).toBe(0);
    expect(await library().purge(new Date(Date.now() + 1000))).toMatchObject({ entries: 1 });
    expect([isStored(file.hash), isStored(kept.hash)]).toEqual([false, true]);
    expect((await db.select().from(projects)).map(({ id }) => id)).toEqual([other]);
  });
});

describe('moving files', () => {
  it('leaves everything that belongs to them as it is', async () => {
    const [from, to] = [await folderIn(undefined, 'From'), await folderIn(undefined, 'To')];
    const inside = await folderIn(to);
    const file = await ready(await add(from, 'a.psd'));
    const [version] = await made<{ id: string }[]>(call('GET', `/psds/${file.id}/versions`));
    await made(call('POST', `/psds/${file.id}/versions/${version!.id}/comments`, { body: 'Hello' }));
    const links = { links: [{ id: randomUUID(), psdId: file.id, hash: file.hash }] };
    await made(call('POST', '/psds/links', links));
    await made(call('POST', `/psds/${file.id}/design`));
    await made(call('POST', `/psds/${file.id}/editing`));
    await sql`INSERT INTO plane_links (code, psd_id, task_id, task_key, task_name, workspace_id)
      VALUES ('def456', ${file.id}, 't', 'EX-1', 'Task', 'w')`;
    const everything = async () => ({
      file: { ...(await call('GET', `/psds/${file.id}`)).body, projectId: '' },
      versions: (await call('GET', `/psds/${file.id}/versions`)).body,
      comments: (await call('GET', `/psds/${file.id}/comments`)).body,
      design: (await call('POST', `/psds/${file.id}/design`)).body.fileId,
      plane: (await call('GET', '/short-links/def456')).body,
      isKnown: (await call('POST', '/psds/links', links)).body[0].isKnown,
    });
    const before = await everything();
    expect(await move([file.id], inside)).toEqual({
      status: 200,
      body: { moved: [{ id: file.id, name: 'a.psd' }], skipped: [] },
    });
    expect(await everything()).toEqual(before);
    expect((await look(from)).psds).toEqual([]);
    expect(await look(inside)).toMatchObject({ psds: [{ id: file.id, projectId: inside }] });
    expect((await call('POST', '/psds/links', links)).body[0].psd.projectId).toBe(inside);
  });

  it('asks when names are in use there, and never writes over a file', async () => {
    const [from, to] = [await folderIn(undefined, 'From'), await folderIn(undefined, 'To')];
    const there = await add(to, 'a.psd');
    await add(to, 'a (2).psd');
    const [a, b] = [await add(from, 'a.psd'), await add(from, 'b.psd')];
    expect(await move([a.id, b.id], to)).toEqual({
      status: 409,
      body: { error: 'name_taken', message: 'There already is a file called “a.psd” in “To”.' },
    });
    expect(names((await look(from)).psds)).toEqual(['a.psd', 'b.psd']);

    expect((await move([a.id, b.id], to, 'skip')).body).toEqual({
      moved: [{ id: b.id, name: 'b.psd' }],
      skipped: [{ id: a.id, name: 'a.psd' }],
    });
    expect(names((await look(from)).psds)).toEqual(['a.psd']);

    expect((await move([a.id], to, 'keep-both')).body.moved).toEqual([
      { id: a.id, name: 'a (3).psd' },
    ]);
    const { psds } = await look(to);
    expect(names(psds)).toEqual(['a (2).psd', 'a (3).psd', 'a.psd', 'b.psd']);
    expect(psds.find(({ id }) => id === there.id)).toMatchObject({ hash: there.hash });
  });

  it('also asks for two files of the same name that are moved together', async () => {
    const [one, two, to] = [await folderIn(undefined), await folderIn(undefined), await folderIn(undefined)];
    const ids = [(await add(one, 'a.psd')).id, (await add(two, 'a.psd')).id];
    expect((await move(ids, to)).status).toBe(409);
    expect((await look(to)).psds).toEqual([]);
    expect((await move(ids, to, 'keep-both')).body.moved).toHaveLength(2);
    expect(names((await look(to)).psds)).toEqual(['a (2).psd', 'a.psd']);
  });

  it('refuses lists that make no sense, and leaves out files that are gone', async () => {
    const [from, to] = [await folderIn(undefined), await folderIn(undefined)];
    for (const ids of [undefined, [], 'text', ['1'], [1]])
      expect((await call('POST', `/projects/${to}/moved`, { ids })).status).toBe(400);
    const [kept, gone] = [await add(from), await add(from)];
    await made(call('DELETE', `/psds/${gone.id}`));
    expect((await move([kept.id, gone.id, randomUUID()], to)).body).toMatchObject({
      moved: [{ id: kept.id }],
      skipped: [],
    });
    await made(call('POST', `/psds/${gone.id}/restore`));
    expect((await look(from)).psds.map(({ id }) => id)).toEqual([gone.id]);
  });
});

describe('two people at once', () => {
  /** A change that somebody else has made but not finished. */
  const unfinished = async (change: (tx: Database) => Promise<unknown>) => {
    let finish = () => {};
    const isAsked = new Promise<void>((done) => (finish = done));
    let begin = () => {};
    const hasBegun = new Promise<void>((done) => (begin = done));
    const work = db.transaction(async (tx) => {
      await change(tx as unknown as Database);
      begin();
      await isAsked;
    });
    await Promise.race([hasBegun, work]);
    return () => (finish(), work);
  };
  const deleting = (id: string) =>
    unfinished((tx) => tx.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, id)));
  /** Resolves when somebody waits for a lock in this database. */
  const someoneWaits = () =>
    expect
      .poll(async () => {
        const [row] = await sql`SELECT count(*)::int AS count FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        return row!.count as number;
      }, POLL)
      .toBeGreaterThan(0);

  it('cannot put anything into a folder that is just being deleted', async () => {
    const [from, top] = [await folderIn(undefined), await folderIn(undefined)];
    const target = await folderIn(top);
    const file = await add(from);
    const gone = await add(target);
    await made(call('DELETE', `/psds/${gone.id}`));
    const dropped = await folderIn(target);
    await made(call('DELETE', `/projects/${dropped}`));
    const attempts = {
      move: () => move([file.id], target),
      'a new folder': () => call('POST', `/projects/${target}/folders`, { name: 'Late' }),
      'an upload': async () =>
        call('POST', `/projects/${target}/psds`, { name: 'late.psd', hash: file.hash }),
      'a file from before': () => call('POST', `/psds/${gone.id}/restore`),
      'a folder from before': () => call('POST', `/projects/${dropped}/restore`),
    };
    for (const [name, attempt] of Object.entries(attempts)) {
      const finish = await deleting(top);
      const answer = attempt();
      await someoneWaits();
      await finish();
      expect(await answer, name).toMatchObject({ status: 404, body: { error: 'folder_gone' } });
      await made(call('POST', `/projects/${top}/restore`));
      expect((await look(target)).psds, name).toEqual([]);
      expect((await look(target)).folders, name).toEqual([]);
    }
    expect((await look(from)).psds.map(({ id }) => id)).toEqual([file.id]);
  });

  it('delete what arrived just before together with the folder', async () => {
    const [from, target] = [await folderIn(undefined), await folderIn(undefined)];
    const file = await add(from);
    // The move holds the folder, so deleting it has to wait.
    const finish = await unfinished(async (tx) => {
      const { holdFolder } = await import('../modules/projects/index.js');
      await holdFolder(tx, target);
      await tx.update(psdAssets).set({ projectId: target }).where(eq(psdAssets.id, file.id));
    });
    const removal = call('DELETE', `/projects/${target}`);
    await someoneWaits();
    await finish();
    expect((await removal).status).toBe(200);
    expect((await call('GET', `/psds/${file.id}`)).status).toBe(404);
    expect((await look(from)).psds).toEqual([]);
    await made(call('POST', `/projects/${target}/restore`));
    expect((await look(target)).psds.map(({ id }) => id)).toEqual([file.id]);
  });

  it('never get two files of one name, and lose none', async () => {
    const to = await folderIn(undefined);
    const sources = await Promise.all(Array.from({ length: 6 }, () => folderIn(undefined)));
    const files: (Named & { hash: string })[] = [];
    for (const folder of sources) files.push(await add(folder, 'a.psd'), await add(folder, 'b.psd'));
    const inFolder = (index: number) => [files[index * 2]!.id, files[index * 2 + 1]!.id];
    const asked = await Promise.all(sources.slice(0, 3).map((_, index) => move(inFolder(index), to)));
    expect(asked.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    const rest = await Promise.all([
      // Somebody uploads the name at the same moment.
      call('POST', `/projects/${to}/psds`, {
        ...{ name: 'a.psd', hash: files[0]!.hash, onConflict: 'keep-both' },
      }),
      ...sources.map((_, index) => move(inFolder(index).reverse(), to, 'keep-both')),
    ]);
    expect(rest.map(({ status }) => status)).toEqual([201, ...sources.map(() => 200)]);
    const { psds } = await look(to);
    expect(psds).toHaveLength(13);
    expect(new Set(names(psds)).size).toBe(13);
    for (const folder of sources) expect((await look(folder)).psds).toEqual([]);
  });

  it('take one file to two folders, and it ends in one of them', async () => {
    const [from, one, two] = [await folderIn(undefined), await folderIn(undefined), await folderIn(undefined)];
    const ids = await Promise.all(Array.from({ length: 8 }, async () => (await add(from)).id));
    const replies = await Promise.all([move(ids, one), move([...ids].reverse(), two)]);
    expect(replies.map(({ status }) => status)).toEqual([200, 200]);
    const [left, right] = [(await look(one)).psds.length, (await look(two)).psds.length];
    expect([left, right].sort()).toEqual([0, 8]);
  });

  it('replace a file that is just moved or renamed, and the new content stays where it was sent', async () => {
    const [from, to] = [await folderIn(undefined), await folderIn(undefined)];
    for (const change of [{ projectId: to }, { name: 'b.psd' }]) {
      const file = await add(from, 'a.psd');
      const hash = await store();
      const finish = await unfinished((tx) =>
        tx.update(psdAssets).set(change).where(eq(psdAssets.id, file.id)),
      );
      const upload = { name: 'a.psd', hash, onConflict: 'replace' };
      const answer = call('POST', `/projects/${from}/psds`, upload);
      await someoneWaits();
      await finish();
      const sent = await made<Named>(answer);
      expect(sent.id).not.toBe(file.id);
      expect((await call('GET', `/psds/${sent.id}`)).body).toMatchObject({
        ...{ projectId: from, name: 'a.psd', hash },
      });
      expect((await call('GET', `/psds/${file.id}`)).body).toMatchObject({
        ...{ projectId: from, name: 'a.psd', hash: file.hash },
        ...change,
      });
      await made(call('DELETE', `/psds/${sent.id}`));
    }
  });

  it('save a file that is just moved, and the version goes with it', async () => {
    const [from, to] = [await folderIn(undefined), await folderIn(undefined)];
    const file = await add(from, 'a.psd');
    const hash = await store();
    const finish = await unfinished((tx) =>
      tx.update(psdAssets).set({ projectId: to }).where(eq(psdAssets.id, file.id)),
    );
    const answer = call('POST', `/psds/${file.id}/versions`, { hash, base: file.hash, older: [] });
    await someoneWaits();
    await finish();
    await made(answer);
    expect((await look(from)).psds).toEqual([]);
    expect((await look(to)).psds).toMatchObject([{ id: file.id, name: 'a.psd', hash }]);
  });

  it('delete a file while it is moved, and it stays deleted', async () => {
    const [from, to] = [await folderIn(undefined), await folderIn(undefined)];
    const file = await add(from);
    const finish = await unfinished((tx) =>
      tx.update(psdAssets).set({ deletedAt: new Date() }).where(eq(psdAssets.id, file.id)),
    );
    const answer = move([file.id], to);
    await someoneWaits();
    await finish();
    expect(await answer).toEqual({ status: 200, body: { moved: [], skipped: [] } });
    expect((await look(to)).psds).toEqual([]);
  });
});

describe('news', () => {
  type News = { projectId?: string; others?: string[] };
  const listen = async () => {
    if (!app.server.listening) await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/psds/events`, { headers: { cookie: ben } });
    const messages: News[] = [];
    socket.on('message', (raw) => messages.push(JSON.parse(String(raw)) as News));
    await expect.poll(() => messages.length, POLL).toBe(1);
    /** The folders that one change is news for. */
    const about = async (change: () => Promise<unknown>) => {
      messages.length = 0;
      await change();
      await expect.poll(() => messages.length, POLL).toBeGreaterThan(0);
      return [
        ...new Set(messages.flatMap(({ projectId, others = [] }) => [projectId!, ...others])),
      ].sort();
    };
    return { about, close: () => socket.close() };
  };

  it('of a folder reach the one around it and all that are in it', async () => {
    const top = await folderIn(undefined);
    const inside = await folderIn(top);
    const deep = await folderIn(inside);
    const { about, close } = await listen();
    const meant = [top, inside, deep].sort();
    const to = `/projects/${inside}`;
    expect(await about(() => call('PATCH', to, { name: 'New' }))).toEqual(meant);
    expect(await about(() => call('DELETE', to))).toEqual(meant);
    expect(await about(() => call('POST', `${to}/restore`))).toEqual(meant);
    expect(await about(() => folderIn(deep))).toContain(deep);
    close();
  });

  it('of a move reach the old folder and the new one', async () => {
    const [from, to] = [await folderIn(undefined), await folderIn(undefined)];
    const file = await ready(await add(from));
    const { about, close } = await listen();
    expect(await about(() => move([file.id], to))).toEqual([from, to].sort());
    close();
  });

  it('of a file that is moved while it is processed reach the new folder', async () => {
    const [from, to] = [await folderIn(undefined), await folderIn(undefined)];
    const seen: string[] = [];
    const working = library();
    working.onChange(({ projectId }) => seen.push(projectId));
    const { hash } = await ready(await add(from));
    // The app of this test must not take it, so it is only there for the queue of this library.
    const [row] = await db
      .insert(psdAssets)
      .values({ projectId: from, name: 'slow.psd', hash, size: 1, status: 'processing' })
      .returning();
    const convert = working.queue.convert.bind(working.queue);
    working.queue.convert = async (asset) => {
      await db.update(psdAssets).set({ projectId: to }).where(eq(psdAssets.id, row!.id));
      return convert(asset);
    };
    await db.update(psdAssets).set({ status: 'queued' }).where(eq(psdAssets.id, row!.id));
    working.queue.wake();
    await working.queue.idle();
    expect(seen).toEqual([from, to]);
  });
});

describe('the database', () => {
  it('works with the version of the app before, which sees all folders side by side', async () => {
    const top = await folderIn(undefined, 'Top');
    const inside = await folderIn(top, 'Inside');
    // What that version asks for, and how it removes a folder for good.
    const shown = await sql`SELECT id, name, created_by, created_at, updated_at, deleted_at
      FROM projects WHERE deleted_at IS NULL ORDER BY name`;
    expect(shown.map(({ name }) => name)).toEqual(['Inside', 'Top']);
    await sql`INSERT INTO projects (name) VALUES ('Made before')`;
    await sql`UPDATE projects SET deleted_at = now() WHERE id = ${top}`;
    await sql`DELETE FROM projects WHERE deleted_at IS NOT NULL`;
    expect((await all()).map(({ name, parentId }) => [name, parentId])).toEqual([
      ['Inside', null],
      ['Made before', null],
    ]);
    expect(await db.execute(query`SELECT 1 FROM projects WHERE id = ${inside}`)).toHaveLength(1);
  });
});
