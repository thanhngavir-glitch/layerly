import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentStore } from '@design-studio/document';
import { makePsd } from '@design-studio/psd-io/samples';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { docUpdates, files } from '../db/schema.js';
import { onlyOpenable, openableBy } from '../modules/files/access.js';
import { fileRoleFor } from '../modules/permissions/index.js';
import { fakePlane, PLANE_KEY, TASK_ID } from './fake-plane.js';
import { emptyTables, openTestDatabase } from './test-database.js';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Person = { id: string; name: string; cookie: string };
type Message = { type: string; code?: string; event?: string; update?: string; clientSeq?: number };

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('picture'),
]);
const TASK = { taskId: TASK_ID, taskKey: 'EX-42', taskName: 'Design the shop screen' };
const PLACE = { pageId: 'page-1', x: 1, y: 2 };

let db: Database;
let sql: SqlClient;
let app: DesignStudioApp;
let plane: Awaited<ReturnType<typeof fakePlane>>;
let port = 0;
/** The first account is the admin, who has no special right here. */
let [admin, owner, other] = [] as unknown as [Person, Person, Person];
let fileId = '';
const sockets: WebSocket[] = [];

async function call(who: Person, method: Method, url: string, payload?: object | Buffer) {
  const response = await app.inject({
    method,
    url: `/api${url}`,
    ...(payload ? { payload } : {}),
    headers: { cookie: who.cookie, ...(Buffer.isBuffer(payload) && { 'content-type': 'image/png' }) },
  });
  return { status: response.statusCode, text: response.body, headers: response.headers };
}
const json = async (...request: Parameters<typeof call>) =>
  JSON.parse((await call(...request)).text) as any;
const setPrivate = (isPrivate: boolean, who = owner, id = fileId) =>
  call(who, 'PUT', `/files/${id}/access`, { isPrivate });
async function signUp(name: string): Promise<Person> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email: `${name}@example.com`, name, password: 'long enough' },
  });
  const cookie = String(response.headers['set-cookie']).split(';')[0]!;
  return { id: response.json().user.id, name, cookie };
}

/** A browser that joins a file, and everything it was sent. */
async function connect(who: Person, id = fileId) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`, { headers: { cookie: who.cookie } });
  sockets.push(socket);
  const messages: Message[] = [];
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.on('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  socket.on('message', (raw) => messages.push(JSON.parse(raw.toString()) as Message));
  await new Promise((resolve) => socket.once('open', resolve));
  const send = (message: object) => socket.send(JSON.stringify(message));
  send({ type: 'join', fileId: id, version: '', appVersion: '0.1.0' });
  const has = (type: string) => vi.waitFor(() => expect(messages.map((m) => m.type)).toContain(type));
  return { socket, messages, closed, send, has };
}
function rectangle(name: string): string {
  const doc = new DocumentStore();
  doc.transact('draw', (store) => void store.createNode('RECTANGLE', undefined, { name }));
  return Buffer.from(doc.exportUpdates()).toString('base64');
}
const names = () =>
  app.rooms.read(fileId, (doc) => doc.getNodeIds().map((id) => doc.getNode(id, false)!.properties.name));

beforeAll(async () => {
  const database = await openTestDatabase('design_studio_private_files_test');
  ({ db, sql } = database);
  await emptyTables(sql, 'users', 'projects', 'plane_connection');
  plane = await fakePlane();
  plane.members = ['admin', 'owner', 'other'];
  app = await buildApp({
    db,
    logStream: { write: () => undefined },
    config: loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: database.url,
      DATA_DIR: mkdtempSync(join(tmpdir(), 'design-studio-private-')),
      PLUGIN_KEY_SECRET: '0123456789abcdef'.repeat(4),
    }),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  port = (app.server.address() as AddressInfo).port;
  admin = await signUp('admin');
  owner = await signUp('owner');
  other = await signUp('other');
  // Somebody who may do everything that a role can allow.
  await call(admin, 'PATCH', `/admin/users/${other.id}`, { role: 'boss' });
  await call(admin, 'PATCH', `/admin/users/${owner.id}`, { role: 'boss' });
  await call(admin, 'PUT', '/plugins/plane', { address: plane.address, key: PLANE_KEY });
});
beforeEach(async () => {
  await emptyTables(sql, 'files');
  plane.links = [];
  fileId = (await json(owner, 'POST', '/files', { name: 'Secret poster' })).id;
});
afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close();
});
afterAll(async () => {
  await app.close();
  await plane.close();
  await closeDatabase(sql);
});

describe('who may open a design file', () => {
  it('is the same for one file, for a list and for a query', async () => {
    const mine = await json(owner, 'POST', '/files', { name: 'Private one' });
    await setPrivate(true, owner, mine.id);
    const all = await db.select().from(files);
    expect(all).toHaveLength(2);
    for (const { id } of [admin, owner, other]) {
      const person = { id, disabled: false };
      const wanted = all.filter((file) => !file.isPrivate || file.ownerId === id).map((f) => f.id);
      expect(wanted).toHaveLength(id === owner.id ? 2 : 1);
      expect(all.filter((file) => fileRoleFor(person, file)).map((f) => f.id)).toEqual(wanted);
      expect(onlyOpenable(person, all).map((f) => f.id)).toEqual(wanted);
      const found = await db.select({ id: files.id }).from(files).where(openableBy(id));
      expect(found.map((f) => f.id).sort()).toEqual([...wanted].sort());
    }
    expect(onlyOpenable({ id: owner.id, disabled: true }, all)).toEqual([]);
  });

  it('is everybody until the owner says something else', async () => {
    expect(await json(other, 'GET', `/files/${fileId}`)).toMatchObject({ isPrivate: false });
    expect(await json(other, 'GET', `/files/${fileId}/access`)).toEqual({
      isPrivate: false,
      owner: { id: owner.id, name: 'owner' },
      belongsToPsd: false,
    });
    // A version of the app that knows nothing of the choice adds a file like this.
    const [old] = await sql`INSERT INTO files (name, owner_id) VALUES ('Old', ${owner.id}) RETURNING is_private`;
    expect(old).toEqual({ is_private: false });
  });

  it('is decided by the owner alone', async () => {
    for (const who of [other, admin]) {
      const refused = await setPrivate(true, who);
      expect([refused.status, JSON.parse(refused.text).error]).toEqual([403, 'owner_only']);
    }
    expect((await call(owner, 'PUT', `/files/${fileId}/access`, { isPrivate: 'yes' })).status).toBe(400);
    expect(JSON.parse((await setPrivate(true)).text)).toMatchObject({ isPrivate: true });
    expect(await json(owner, 'GET', '/files')).toMatchObject([{ id: fileId, isPrivate: true }]);
    for (const who of [other, admin]) expect((await setPrivate(false, who)).status).toBe(404);
    expect(JSON.parse((await setPrivate(false)).text)).toMatchObject({ isPrivate: false });
    expect((await call(other, 'GET', `/files/${fileId}`)).status).toBe(200);
  });
});

describe('a private file for everybody else', () => {
  it('answers in every address as if it did not exist', async () => {
    const thread = await json(owner, 'POST', `/files/${fileId}/comments`, { ...PLACE, body: 'Hi' });
    await call(owner, 'PUT', `/files/${fileId}/thumbnail`, PNG);
    await setPrivate(true);
    const routes = app.routes.filter(
      ({ method, url }) => url.includes(':fileId') && method !== 'HEAD' && method !== 'OPTIONS',
    );
    expect(routes.map(({ method, url }) => `${method} ${url.slice('/api/files/:fileId'.length)}`).sort()).toEqual([
      'DELETE ',
      'DELETE /comments/:threadId',
      'DELETE /comments/:threadId/replies/:commentId',
      'GET ',
      'GET /access',
      'GET /comments',
      'GET /plane-links',
      'GET /psd',
      'GET /thumbnail',
      'PATCH ',
      'PATCH /comments/:threadId',
      'PATCH /comments/:threadId/replies/:commentId',
      'POST /comments',
      'POST /comments/:threadId/replies',
      'POST /opened',
      'POST /plane-links',
      'POST /psd/save',
      'POST /psd/take',
      'POST /psd/words',
      'PUT /access',
      'PUT /thumbnail',
    ]);
    const bodies: Record<string, object | Buffer> = {
      '/thumbnail': PNG,
      '/access': { isPrivate: false },
      '/comments': { ...PLACE, body: 'Me too' },
      '/plane-links': { ...TASK, nodeId: '1@2', name: 'Frame' },
    };
    const ask = (who: Person, { method, url }: (typeof routes)[number], id: string) => {
      const path = url
        .slice('/api'.length)
        .replace(':fileId', id)
        .replace(':threadId', thread.id)
        .replace(':commentId', thread.comments[0].id);
      const body = bodies[url.slice('/api/files/:fileId'.length)] ?? { name: 'Mine', body: 'x' };
      const needsBody = method !== 'GET' && method !== 'DELETE';
      return call(who, method as Method, path, needsBody ? body : undefined);
    };
    for (const who of [other, admin])
      for (const route of routes) {
        const about = `${route.method} ${route.url}`;
        const refused = await ask(who, route, fileId);
        const missing = await ask(who, route, randomUUID());
        expect([refused.status, refused.text], about).toEqual([404, missing.text]);
        const known = Object.keys(refused.headers).filter((name) => name !== 'date');
        expect(known, about).toEqual(Object.keys(missing.headers).filter((name) => name !== 'date'));
      }
    // Nothing of it was changed, and the owner goes on as before.
    expect(await json(owner, 'GET', `/files/${fileId}`)).toMatchObject({ name: 'Secret poster', isPrivate: true });
    expect((await call(owner, 'GET', `/files/${fileId}/thumbnail`)).status).toBe(200);
    const { threads } = await json(owner, 'GET', `/files/${fileId}/comments`);
    expect(threads).toHaveLength(1);
    expect(threads[0].comments).toHaveLength(1);
  });

  it('is in no list, although they had it open and were named in it', async () => {
    const theirs = [await connect(other), await connect(admin)];
    await Promise.all(theirs.map(({ has }) => has('sync')));
    for (const who of [other, admin]) await call(who, 'POST', `/files/${fileId}/opened`);
    const mentions = [other.id, admin.id];
    const body = 'Look, @other and @admin';
    await call(owner, 'POST', `/files/${fileId}/comments`, { ...PLACE, body, mentions });
    // Every address without a parameter, also those that are added later.
    const lists = app.routes.filter(
      ({ method, url }) => method === 'GET' && /^\/api\/(?!auth\/)[^:*]+$/.test(url),
    );
    expect(lists.length).toBeGreaterThan(5);
    const showing = async (who: Person) => {
      const answers = await Promise.all(
        lists.map(async ({ url }) => ({ url, text: (await call(who, 'GET', url.slice(4))).text })),
      );
      return answers
        .filter(({ text }) => text.includes(fileId) || text.includes('Secret poster'))
        .map(({ url }) => url);
    };
    const shown = ['/api/notifications', '/api/recents'];
    for (const who of [other, admin]) expect((await showing(who)).sort()).toEqual(shown);
    await setPrivate(true);
    for (const who of [other, admin]) expect(await showing(who)).toEqual([]);
    expect(await showing(owner)).toContain('/api/files');
  });

  it('offers nobody to mention, and keeps its news back until it is public again', async () => {
    const comments = `/files/${fileId}/comments`;
    const mentions = [other.id];
    const thread = await json(owner, 'POST', comments, { ...PLACE, body: 'Look, @other', mentions });
    await json(owner, 'POST', `${comments}/${thread.id}/replies`, { body: 'Again, @other', mentions });
    expect(await json(other, 'GET', '/notifications')).toHaveLength(2);
    expect((await json(owner, 'GET', comments)).people).toHaveLength(3);

    await setPrivate(true);
    expect(await json(other, 'GET', '/notifications')).toEqual([]);
    expect((await json(owner, 'GET', comments)).people).toEqual([{ id: owner.id, name: 'owner' }]);
    const elsewhere = await connect(other, (await json(other, 'POST', '/files', { name: 'Mine' })).id);
    await elsewhere.has('sync');
    await json(owner, 'POST', `${comments}/${thread.id}/replies`, { body: 'Secret, @other', mentions });
    // Reading everything must not take away what they have not seen.
    await call(other, 'POST', '/notifications/read', {});
    elsewhere.send({ type: 'ping' });
    await elsewhere.has('pong');
    expect(elsewhere.messages.filter(({ event }) => event === 'notification')).toEqual([]);

    await setPrivate(false);
    const news = await json(other, 'GET', '/notifications');
    expect(news).toHaveLength(3);
    expect(news.every(({ read }: { read: boolean }) => !read)).toBe(true);
    await call(other, 'POST', '/notifications/read', {});
    expect((await json(other, 'GET', '/notifications')).every(({ read }: { read: boolean }) => read)).toBe(true);
  });

  it('cannot be found or unlinked through its short link', async () => {
    const link = await json(owner, 'POST', `/files/${fileId}/plane-links`, { ...TASK, nodeId: '1@2', name: 'Shop' });
    expect((await call(other, 'GET', `/short-links/${link.code}`)).status).toBe(200);
    await setPrivate(true);
    for (const [method, path] of [
      ['GET', '/short-links'],
      ['DELETE', '/plane-links'],
    ] as const)
      for (const who of [other, admin]) {
        const refused = await call(who, method, `${path}/${link.code}`);
        const unknown = await call(who, method, `${path}/zzzzzz`);
        expect([refused.status, refused.text]).toEqual([404, unknown.text]);
      }
    expect(await json(owner, 'GET', `/short-links/${link.code}`)).toEqual({ fileId, nodeId: '1@2' });
    expect((await call(owner, 'DELETE', `/plane-links/${link.code}`)).status).toBe(200);
  });
});

describe('names of private files in Plane', () => {
  const nameInPlane = () => plane.links.map(({ name }) => name);

  it('are not told, and those told before are replaced', async () => {
    const nodeId = (await app.rooms.change(
      fileId,
      'test',
      (doc) => doc.createNode('FRAME', doc.getChildren()[0], { name: 'Shop screen' }),
      async () => undefined,
    ))!;
    const link = (task: object, name = 'Shop screen') =>
      json(owner, 'POST', `/files/${fileId}/plane-links`, { ...TASK, ...task, nodeId, name });
    await link({});
    expect(nameInPlane()).toEqual(['Shop screen']);
    await setPrivate(true);
    await vi.waitFor(() => expect(nameInPlane()).toEqual(['Private design']));
    await link({ taskId: plane.tasks[1]!.id });
    expect(nameInPlane()).toEqual(['Private design', 'Private design']);
    await setPrivate(false);
    await vi.waitFor(() => expect(nameInPlane()).toEqual(['Shop screen', 'Shop screen']));
    // The last choice counts, however fast they follow each other.
    for (const isPrivate of [true, false, true]) await setPrivate(isPrivate);
    await vi.waitFor(() => expect(nameInPlane()).toEqual(['Private design', 'Private design']));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(nameInPlane()).toEqual(['Private design', 'Private design']);
  });

  it('are replaced when the file becomes private while a link is being made', async () => {
    plane.onCall = async ({ method }) => {
      if (method !== 'POST') return;
      plane.onCall = undefined;
      // The new name is there before the first request goes on and brings the old one.
      await setPrivate(true);
      await vi.waitFor(() => expect(nameInPlane()).toEqual(['Private design']));
    };
    await call(owner, 'POST', `/files/${fileId}/plane-links`, { ...TASK, nodeId: '1@2', name: 'Shop' });
    await vi.waitFor(() => expect(nameInPlane()).toEqual(['Private design']));
  });
});

describe('a link in Plane that was made at another address of the app', () => {
  const link = async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/files/${fileId}/plane-links`,
      headers: { cookie: owner.cookie, host: 'studio.local:4422' },
      payload: { ...TASK, nodeId: '1@2', name: 'Shop' },
    });
    expect(response.statusCode).toBe(200);
    return response.json().code as string;
  };
  const storedId = async (code: string) =>
    (await sql`SELECT plane_link_id FROM plane_links WHERE code = ${code}`)[0]!.plane_link_id as string;
  const nameInPlane = () => plane.links.map(({ name }) => name);

  it('is replaced when the file becomes private, and can be removed after that', async () => {
    const code = await link();
    await setPrivate(true);
    await vi.waitFor(() => expect(nameInPlane()).toEqual(['Private design']));
    await vi.waitFor(async () => expect(await storedId(code)).toBe(plane.links[0]!.id));
    expect((await call(owner, 'DELETE', `/plane-links/${code}`)).status).toBe(200);
    expect(plane.links).toEqual([]);
  });

  it('is replaced with the next change when Plane could not remove it at once', async () => {
    const code = await link();
    const old = plane.links[0]!.id;
    plane.script = [undefined, { status: 500 }];
    await setPrivate(true);
    await vi.waitFor(() => expect(plane.script).toEqual([]));
    expect(await storedId(code)).toBe(old);
    await setPrivate(true);
    await vi.waitFor(() => expect(nameInPlane()).toEqual(['Private design']));
    await vi.waitFor(async () => expect(await storedId(code)).toBe(plane.links[0]!.id));
  });
});

describe('the realtime connection of a private file', () => {
  it('is refused like that of a file that does not exist', async () => {
    await setPrivate(true);
    for (const who of [other, admin]) {
      const refused = await connect(who);
      const missing = await connect(who, randomUUID());
      expect(await refused.closed).toEqual(await missing.closed);
      expect(refused.messages).toEqual(missing.messages);
      expect(refused.messages[0]).toMatchObject({ type: 'error', code: 'NOT_FOUND' });
      expect(refused.messages.some(({ type }) => type === 'welcome' || type === 'sync')).toBe(false);
    }
    const mine = await connect(owner);
    await mine.has('sync');
  });

  it('ends at once for others, keeps what they drew, and starts again when it is public', async () => {
    const [mine, theirs] = [await connect(owner), await connect(other)];
    await Promise.all([mine.has('sync'), theirs.has('sync')]);
    theirs.send({ type: 'update', clientSeq: 1, update: rectangle('Theirs') });
    await theirs.has('ack');
    await setPrivate(true);
    expect(await theirs.closed).toEqual({ code: 1008, reason: 'file not found' });
    expect(theirs.messages.at(-1)).toMatchObject({ type: 'error', code: 'NOT_FOUND' });
    expect(await names()).toContain('Theirs');

    // The owner has not noticed anything, and nobody else hears of what they do now.
    const heard = theirs.messages.length;
    mine.send({ type: 'update', clientSeq: 1, update: rectangle('Mine') });
    await mine.has('ack');
    expect(mine.socket.readyState).toBe(WebSocket.OPEN);
    expect(theirs.messages).toHaveLength(heard);
    expect((await db.select().from(docUpdates).where(eq(docUpdates.fileId, fileId))).length).toBeGreaterThan(1);

    await setPrivate(false);
    const again = await connect(other);
    await again.has('sync');
    expect(await names()).toEqual(expect.arrayContaining(['Mine', 'Theirs']));
  });

  it('tells every window that stays when the choice changes, and nobody who has to leave', async () => {
    const changes = ({ messages }: Awaited<ReturnType<typeof connect>>) =>
      messages.filter(({ event }) => event === 'access_changed').length;
    const windows = [await connect(owner), await connect(owner)];
    const theirs = await connect(other);
    await Promise.all([...windows, theirs].map(({ has }) => has('sync')));
    await setPrivate(true);
    await vi.waitFor(() => expect(windows.map(changes)).toEqual([1, 1]));
    await theirs.closed;
    expect(changes(theirs)).toBe(0);
    await setPrivate(false);
    await vi.waitFor(() => expect(windows.map(changes)).toEqual([2, 2]));
  });

  it('ends in the same way when the file is deleted', async () => {
    const [mine, theirs] = [await connect(owner), await connect(other)];
    await Promise.all([mine.has('sync'), theirs.has('sync')]);
    await setPrivate(true);
    await call(owner, 'DELETE', `/files/${fileId}`);
    expect(await mine.closed).toEqual(await theirs.closed);
    expect(mine.messages.at(-1)).toEqual(theirs.messages.at(-1));
  });

  it('does not let anybody slip in while the file becomes private', async () => {
    // It happens after they were found to be allowed, and before they are in the file.
    const open = app.rooms.open.bind(app.rooms);
    const spy = vi.spyOn(app.rooms, 'open').mockImplementationOnce(async (id) => {
      const room = await open(id);
      await setPrivate(true);
      return room;
    });
    const theirs = await connect(other);
    expect(await theirs.closed).toEqual({ code: 1008, reason: 'file not found' });
    expect(theirs.messages.some(({ type }) => type === 'welcome' || type === 'sync')).toBe(false);
    spy.mockRestore();
    await app.rooms.idle();
    expect(app.rooms.isInUse(fileId)).toBe(false);
  });
});

describe('the design file of a PSD', () => {
  it('stays public, also when it was private while it was being made', async () => {
    const folder = (await json(owner, 'POST', '/projects', { name: 'Events' })).id;
    const content = Buffer.from(
      makePsd(8, 8, [{ id: 1, name: 'Box', left: 0, top: 0, right: 8, bottom: 8, paint: () => [9, 9, 9, 255] }]),
    );
    const stored = await app.inject({
      method: 'POST',
      url: '/api/blobs',
      headers: { cookie: owner.cookie, 'content-type': 'application/octet-stream' },
      payload: content,
    });
    const { id } = await json(owner, 'POST', `/projects/${folder}/psds`, {
      name: 'Banner.psd',
      hash: stored.json().hash,
    });
    await vi.waitFor(async () => expect((await json(owner, 'GET', `/psds/${id}`)).status).toBe('ready'), 20_000);
    // Its owner sees the new file in the list and is faster than the server.
    const change = app.rooms.change.bind(app.rooms);
    const spy = vi.spyOn(app.rooms, 'change').mockImplementationOnce(async (file, ...rest) => {
      await setPrivate(true, owner, file);
      return change(file, ...rest);
    });
    const design = (await json(owner, 'POST', `/psds/${id}/design`)).fileId as string;
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect((await call(other, 'GET', `/files/${design}`)).status).toBe(200);

    const refused = await setPrivate(true, owner, design);
    expect([refused.status, JSON.parse(refused.text).error]).toEqual([409, 'belongs_to_psd']);
    expect(await json(other, 'GET', `/files/${design}/access`)).toMatchObject({ isPrivate: false, belongsToPsd: true });
    expect((await call(other, 'GET', `/files/${design}/psd`)).status).toBe(200);
    expect(await json(other, 'POST', `/psds/${id}/design`)).toMatchObject({ fileId: design });
  }, 40_000);
});
