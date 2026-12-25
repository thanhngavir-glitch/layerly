import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import type { ThreadView } from '../modules/comments/index.js';
import { openTestDatabase, SERVER_URL } from './test-database.js';

let db: Database;
let sql: SqlClient;
let app: DesignStudioApp;
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Person = { id: string; name: string; cookie: string };
let [admin, ann, bao] = [] as unknown as [Person, Person, Person];
let fileId = '';
const PLACE = { pageId: 'page-1', x: 120.5, y: -40 };

async function call(who: Person | undefined, method: Method, url: string, payload?: object) {
  const response = await app.inject({
    method,
    url,
    ...(payload ? { payload } : {}),
    headers: who ? { cookie: who.cookie } : {},
  });
  return { status: response.statusCode, body: response.json() as any };
}
async function join_(name: string): Promise<Person> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email: `${name.toLowerCase().replace(/\W/g, '')}@example.com`, password: 'password-1', name },
  });
  const cookie = String(response.headers['set-cookie']).split(';')[0]!;
  return { id: response.json().user.id, name, cookie };
}
const at = (path = '') => `/api/files/${fileId}/comments${path}`;
const start = async (who: Person, body: string, more: object = {}) =>
  (await call(who, 'POST', at(), { ...PLACE, body, ...more })).body as ThreadView;
const reply = (who: Person, thread: ThreadView, body: string, mentions: string[] = []) =>
  call(who, 'POST', at(`/${thread.id}/replies`), { body, mentions });
const threads = async () => (await call(ann, 'GET', at())).body.threads as ThreadView[];
const news = async (who: Person) => (await call(who, 'GET', '/api/notifications')).body as any[];

beforeAll(async () => {
  ({ db, sql } = await openTestDatabase('design_studio_comments_test'));
  const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-comments-'));
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: SERVER_URL,
    DATA_DIR: dataDir,
  });
  app = await buildApp({ config, db });
  admin = await join_('Admin');
  ann = await join_('Ann');
  bao = await join_('Bảo Trần');
  // Both may start comments, but neither may touch what others wrote.
  for (const { id } of [ann, bao]) await call(admin, 'PATCH', `/api/admin/users/${id}`, { role: 'dev' });
});
beforeEach(async () => {
  await sql`TRUNCATE files, comment_threads, comments, notifications CASCADE`;
  fileId = (await call(ann, 'POST', '/api/files', { name: 'Game' })).body.id;
});
afterAll(async () => {
  await app.close();
  await closeDatabase(sql);
});

describe('comment threads', () => {
  it('keeps the place, the text and the replies in order', async () => {
    const node = { nodeId: '1@2', nodeX: 10, nodeY: 20.25 };
    const thread = await start(ann, '  <b>Nền</b> hơi tối\nnhỉ?  ', node);
    expect(thread).toMatchObject({ ...PLACE, ...node, resolved: false, revision: 1 });
    await reply(bao, thread, 'Đồng ý');
    const { body } = await reply(ann, thread, 'Đã sửa');
    expect(body.revision).toBe(3);
    const [stored] = await threads();
    expect(stored!.comments.map((comment) => [comment.author.name, comment.body])).toEqual([
      ['Ann', '<b>Nền</b> hơi tối\nnhỉ?'],
      ['Bảo Trần', 'Đồng ý'],
      ['Ann', 'Đã sửa'],
    ]);
    expect(stored).toEqual(body);
  });

  it('gives every change its own revision, also when several people write at once', async () => {
    const thread = await start(ann, 'One');
    const replies = await Promise.all(
      Array.from({ length: 8 }, (_, index) => reply(index % 2 ? ann : bao, thread, `Reply ${index}`)),
    );
    expect(replies.map(({ body }) => body.revision).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    const [stored] = await threads();
    const last = replies.find(({ body }) => body.revision === 9)!;
    expect(last.body).toEqual(stored);
    expect(stored!.comments).toHaveLength(9);
  });

  it('resolves and opens again', async () => {
    const thread = await start(ann, 'Done?');
    expect((await call(bao, 'PATCH', at(`/${thread.id}`), { resolved: true })).body.resolved).toBe(true);
    expect((await call(ann, 'PATCH', at(`/${thread.id}`), { resolved: false })).body.resolved).toBe(false);
    const moved = await call(bao, 'PATCH', at(`/${thread.id}`), { place: { pageId: 'page-1', x: 5, y: 6 } });
    expect(moved.body).toMatchObject({ x: 5, y: 6, resolved: false });
  });

  it('refuses text that is empty or too long, and places that are not numbers', async () => {
    for (const payload of [
      { ...PLACE, body: '   ' },
      { ...PLACE, body: 'x'.repeat(5001) },
      { ...PLACE, x: 'left', body: 'Hi' },
      { body: 'Hi' },
    ])
      expect((await call(ann, 'POST', at(), payload)).status).toBe(400);
    expect(await threads()).toEqual([]);
  });
});

describe('who may do what', () => {
  it('lets only the author and admins change or delete a comment', async () => {
    const thread = await start(ann, 'Mine');
    const { body } = await reply(bao, thread, 'Yours');
    const [first, second] = (body as ThreadView).comments;
    const one = (id: string) => at(`/${thread.id}/replies/${id}`);
    expect((await call(bao, 'PATCH', one(first!.id), { body: 'Changed' })).status).toBe(403);
    expect((await call(bao, 'DELETE', one(first!.id))).status).toBe(403);
    expect((await call(ann, 'DELETE', at(`/${thread.id}`))).status).toBe(403);
    const edited = await call(ann, 'PATCH', one(first!.id), { body: 'Better' });
    expect(edited.body.comments[0]).toMatchObject({ body: 'Better' });
    expect(edited.body.comments[0].editedAt).toBeTruthy();
    expect((await call(admin, 'DELETE', one(first!.id))).status).toBe(200);
    expect((await threads())[0]!.comments.map((comment) => comment.id)).toEqual([second!.id]);
    expect((await call(bao, 'DELETE', one(second!.id))).status).toBe(200);
    expect(await threads()).toEqual([]);
  });

  it('deletes a thread for the only person in it and for admins', async () => {
    const [own, shared] = [await start(ann, 'Own'), await start(ann, 'Shared')];
    await reply(bao, shared, 'Hello');
    expect((await call(ann, 'DELETE', at(`/${own.id}`))).status).toBe(200);
    expect((await call(bao, 'DELETE', at(`/${shared.id}`))).status).toBe(403);
    expect((await call(admin, 'DELETE', at(`/${shared.id}`))).status).toBe(200);
    expect(await threads()).toEqual([]);
  });

  it('tells nothing to people who are not signed in', async () => {
    const thread = await start(ann, 'Secret');
    for (const [method, url] of [
      ['GET', at()],
      ['POST', at()],
      ['PATCH', at(`/${thread.id}`)],
      ['DELETE', at(`/${thread.id}`)],
      ['GET', '/api/notifications'],
      ['POST', '/api/notifications/read'],
    ] as [Method, string][])
      expect(await call(undefined, method, url, method === 'GET' ? undefined : {})).toMatchObject({
        status: 401,
        body: { error: 'unauthorized' },
      });
  });

  it('does not reach a thread through another file', async () => {
    const thread = await start(ann, 'Here');
    const other = (await call(bao, 'POST', '/api/files', { name: 'Other' })).body.id;
    const url = `/api/files/${other}/comments/${thread.id}`;
    expect((await call(admin, 'DELETE', url)).status).toBe(404);
    expect((await call(admin, 'POST', `${url}/replies`, { body: 'Hi' })).status).toBe(404);
    expect((await call(admin, 'DELETE', at('/nonsense'))).status).toBe(404);
    expect((await call(ann, 'DELETE', `/api/files/${fileId}`)).status).toBe(200);
    expect((await sql`SELECT count(*)::int AS count FROM comments`)[0]!.count).toBe(0);
  });
});

describe('notifications', () => {
  it('reports mentions and replies once, to everyone but the author', async () => {
    const thread = await start(ann, 'Xem giúp @Bảo Trần', { mentions: [bao.id, ann.id] });
    expect(thread.comments[0]!.mentions).toEqual([{ id: bao.id, name: 'Bảo Trần' }]);
    expect(await news(bao)).toMatchObject([
      { kind: 'mention', actor: { name: 'Ann' }, fileName: 'Game', threadId: thread.id, read: false },
    ]);
    expect(await news(ann)).toEqual([]);
    await reply(bao, thread, 'Ok @Ann', [ann.id]);
    await reply(admin, thread, 'Fine');
    expect((await news(ann)).map(({ kind }) => kind)).toEqual(['reply', 'mention']);
    expect((await news(bao)).map(({ kind }) => kind)).toEqual(['reply', 'mention']);
    await call(bao, 'POST', '/api/notifications/read', { threadId: thread.id });
    expect((await news(bao)).every(({ read }) => read)).toBe(true);
    expect((await news(ann)).every(({ read }) => !read)).toBe(true);
    await call(ann, 'POST', '/api/notifications/read', {});
    expect((await news(ann)).every(({ read }) => read)).toBe(true);
  });

  it('ignores ids of people who are not named in the text', async () => {
    const thread = await start(ann, 'Nobody here', { mentions: [bao.id] });
    expect(thread.comments[0]!.mentions).toEqual([]);
    expect(await news(bao)).toEqual([]);
    const [comment] = thread.comments;
    await call(ann, 'PATCH', at(`/${thread.id}/replies/${comment!.id}`), {
      body: 'Now @Bảo Trần',
      mentions: [bao.id],
    });
    expect(await news(bao)).toHaveLength(1);
    await call(ann, 'DELETE', at(`/${thread.id}`));
    expect(await news(bao)).toEqual([]);
  });

  it('lists the people who can be mentioned without their email', async () => {
    const { people } = (await call(bao, 'GET', at())).body;
    expect(people).toEqual([
      { id: admin.id, name: 'Admin' },
      { id: ann.id, name: 'Ann' },
      { id: bao.id, name: 'Bảo Trần' },
    ]);
  });
});

describe('live updates', () => {
  it('sends changes to everyone in the file and notifications to the person', async () => {
    const received = new Map<Person, any[]>();
    for (const who of [ann, bao]) {
      const messages: any[] = [];
      received.set(who, messages);
      const socket = { readyState: 1, send: (data: string) => messages.push(JSON.parse(data)), close: () => undefined, on: () => undefined };
      await app.rooms.join(socket, { id: who.id, name: who.name } as never, fileId, who.id, '0.1.0', '');
      messages.length = 0;
    }
    const thread = await start(ann, 'Hi @Bảo Trần', { mentions: [bao.id] });
    const events = (who: Person) => received.get(who)!.filter(({ type }) => type === 'event').map(({ event }) => event);
    expect(events(bao)).toContain('notification');
    expect(events(ann)).not.toContain('notification');
    for (const who of [ann, bao])
      expect(received.get(who)!.find(({ event }) => event === 'comment_thread').payload.thread).toMatchObject({
        id: thread.id,
        comments: [{ body: 'Hi @Bảo Trần' }],
      });
    await call(ann, 'DELETE', at(`/${thread.id}`));
    expect(received.get(bao)!.at(-1)).toMatchObject({ event: 'comment_thread_deleted', payload: { threadId: thread.id } });
  });
});
