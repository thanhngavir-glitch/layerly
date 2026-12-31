import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePsd, makeText, type MadeLayer } from '@design-studio/psd-io/samples';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { blobKey } from '../modules/blobs/index.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import {
  BUSY,
  fakePlane,
  OTHER_TASK_ID,
  OTHER_WORKSPACE_ID,
  PLANE_KEY,
  planePerson,
  TASK_ID,
} from './fake-plane.js';
import { emptyTables, openTestDatabase } from './test-database.js';

const DAY_MS = 86_400_000;
const SHARE = 'https://design.example.com';
const SHOP = { taskId: TASK_ID, taskKey: 'EX-42', taskName: 'Design the shop screen' };
const GIFT = { taskId: OTHER_TASK_ID, taskKey: 'EX-43', taskName: 'Draw the gift box' };
const TIMEOUT = { timeout: 20_000, interval: 30 };
vi.setConfig({ testTimeout: 40_000 });

const box = (
  id: number,
  name: string,
  left: number,
  red = 200,
  more: MadeLayer = {},
): MadeLayer => ({
  ...{ id, name, left, top: 0, right: left + 10, bottom: 10, paint: [red, 20, 30, 255] },
  ...more,
});
const popup = (...children: MadeLayer[]): MadeLayer => ({ id: 1, name: 'Popup', children });
let seed = 0;
/** Every file is a new one, also with the same layers. */
const file = (...layers: MadeLayer[]) => {
  seed += 1;
  return makePsd(80, 20, layers, { composite: [seed % 256, seed >> 8, 0, 255] });
};

type Person = { id: string; name: string; cookie: string };
type Psd = { id: string; hash: string; version: number; status: string; isChangedForTask: boolean };
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

let db: Database;
let sql: SqlClient;
let app: DesignStudioApp;
let plane: Awaited<ReturnType<typeof fakePlane>>;
let [admin, art, dev, ben] = [] as unknown as [Person, Person, Person, Person];
/** What Ben may do in the folders, unless a test says otherwise. */
let roleOfBen: Role | null | undefined;
let folder = '';
let psd: Psd;
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-plane-changes-'));

const call = async (who: Person, method: Method, path: string, payload?: object) => {
  const reply = await app.inject({
    ...{ method, url: `/api${path}`, headers: { cookie: who.cookie } },
    ...(payload && { payload }),
  });
  return { status: reply.statusCode, body: reply.json() as any };
};
const signUp = async (name: string): Promise<Person> => {
  const payload = { email: `${name}@example.com`, name, password: 'password-1' };
  const reply = await app.inject({ method: 'POST', url: '/api/auth/signup', payload });
  return {
    id: reply.json().user.id,
    name,
    cookie: String(reply.headers['set-cookie']).split(';')[0]!,
  };
};
const store = async (content: Uint8Array) => {
  const headers = { cookie: art.cookie, 'content-type': 'application/octet-stream' };
  await app.inject({ method: 'POST', url: '/api/blobs', headers, payload: Buffer.from(content) });
  return createHash('sha256').update(content).digest('hex');
};
const load = async (id = psd.id) => (await call(art, 'GET', `/psds/${id}`)).body as Psd;
const ready = () =>
  vi.waitFor(async () => {
    psd = await load();
    expect(psd.status).toBe('ready');
  }, TIMEOUT);
const add = async (...layers: MadeLayer[]) => {
  const body = { name: 'Shop.psd', hash: await store(file(...layers)) };
  psd = (await call(art, 'POST', `/projects/${folder}/psds`, body)).body;
  await ready();
};
/** Saves the next version, and waits for its layers and for what Plane says about its tasks. */
const save = async (...layers: MadeLayer[]) => {
  const { id, hash: base } = await load();
  const body = { hash: await store(file(...layers)), base, older: [] };
  expect((await call(art, 'POST', `/psds/${id}/versions`, body)).status).toBe(200);
  await ready();
  await new Promise((done) => setTimeout(done, 60));
};
const linkTo = async (task = SHOP) =>
  (await call(art, 'POST', `/psds/${psd.id}/plane-links`, task)).body.code as string;
const listed = async (who = art) =>
  (await call(who, 'GET', `/psds/${psd.id}/plane-links`)).body.links;
const refreshed = async (who = art) =>
  (await call(who, 'POST', `/psds/${psd.id}/plane-links/refresh`)).body.links;
/** As if the last answer of Plane was from some time ago. */
const later = () => sql`UPDATE plane_links SET checked_at = checked_at - interval '61 seconds'`;
const changes = (code: string, who = dev, from?: number) =>
  call(who, 'GET', `/plane-links/${code}/changes${from ? `?from=${from}` : ''}`);
const lines = async (code: string, from?: number) =>
  (await changes(code, dev, from)).body.changes.map((change: Record<string, string>) =>
    [change.kind, change.layer, change.detail].filter(Boolean).join(' | '),
  );
/** Sends every change, unless `body` says which. */
const send = async (code: string, body: object = {}, who = art) => {
  const { fromVersion = 1, changes: all = [] } = (await changes(code, who)).body;
  const chosen = [...all.keys()];
  const about = { fromVersion, toVersion: psd.version, chosen };
  return call(who, 'POST', `/plane-links/${code}/changes`, { ...about, ...body });
};
const replaced = (code: string, version = psd.version, who = dev) =>
  call(who, 'POST', `/plane-links/${code}/replaced`, { version });
const statusCalls = () =>
  plane.calls.filter(({ method, path }) => method === 'GET' && /\/links\/[^/]+\/$/.test(path));
const changeCalls = () => plane.calls.filter(({ path }) => path.endsWith('/changes/'));
/** The library at another time, as if nobody had been there in between. */
const libraryAt = (time: number, keep = 20) =>
  new PsdLibrary({
    ...{ db, storage: app.storage, dataDir, editMinutes: 120 },
    versions: { keep, days: 90, pickDays: 3 },
    limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
    log: { error: () => undefined },
    now: () => new Date(time),
  });
const numbers = async () =>
  (await call(art, 'GET', `/psds/${psd.id}/versions`)).body.map(
    ({ number }: { number: number }) => number,
  );
const keptNumbers = async () =>
  (await sql`SELECT number FROM psd_version_layers ORDER BY number`).map(({ number }) => number);

beforeAll(async () => {
  let url: string;
  ({ db, sql, url } = await openTestDatabase('design_studio_plane_changes_test'));
  const config = loadConfig({
    ...{ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir, PUBLIC_ORIGIN: SHARE },
    PLUGIN_KEY_SECRET: '0123456789abcdef'.repeat(4),
  });
  app = await buildApp({
    ...{ config, db, logStream: { write: () => undefined } },
    roleFor: (user, project) =>
      user.name === 'ben' && roleOfBen !== undefined ? roleOfBen : roleFor(user, project),
  });
  await app.ready();
  [admin, art, dev, ben] = [
    ...[await signUp('admin'), await signUp('art'), await signUp('dev'), await signUp('ben')],
  ] as [Person, Person, Person, Person];
  await call(admin, 'PATCH', `/admin/users/${dev.id}`, { role: 'dev' });
});
beforeEach(async () => {
  await emptyTables(sql, 'projects', 'plane_connection');
  roleOfBen = undefined;
  plane = await fakePlane();
  plane.members = ['admin', 'art', 'dev', 'ben'];
  await call(admin, 'PUT', '/plugins/plane', { address: plane.address, key: PLANE_KEY });
  folder = (await call(art, 'POST', '/projects', { name: 'Events' })).body.id;
  await add(popup(box(2, 'Button', 0), box(3, 'Icon', 20)));
});
afterEach(() => plane.close());
afterAll(async () => {
  await app?.close();
  await closeDatabase(sql);
  rmSync(dataDir, { recursive: true, force: true });
});

describe('the version somebody took', () => {
  it('is the one that was there when the task was started', async () => {
    const code = await linkTo();
    expect(await refreshed()).toMatchObject([
      { code, work: { state: 'In Progress', taken: null } },
    ]);
    await save(popup(box(2, 'Button', 0, 90)));
    plane.tasks[0]!.assignees = [planePerson('dev'), planePerson('ben')];
    plane.start('dev');
    await save(popup(box(2, 'Button', 0, 60)));
    // Saving asks Plane, so the page of the file does not have to be opened first.
    const [{ work }] = await listed();
    expect(work).toMatchObject({
      taken: { by: ['dev', 'ben'], version: 2, at: plane.tasks[0]!.startedAt },
      ...{ replaced: null, sent: null, tells: ['dev', 'ben'] },
    });
    await save(popup(box(2, 'Button', 0, 30)));
    expect((await listed())[0].work.taken.version).toBe(2);
  });

  it('is the one that was there when the link was made, for a task that was started before', async () => {
    plane.start('dev', new Date(Date.now() - DAY_MS));
    await save(popup(box(2, 'Button', 0, 90)));
    await linkTo();
    const [{ work }] = await refreshed();
    expect(work.taken).toMatchObject({ by: ['dev'], version: 2 });
    expect(Date.parse(work.taken.at)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('is forgotten when the task goes back, and is another one when it is started again', async () => {
    await linkTo();
    plane.start('dev');
    await refreshed();
    Object.assign(plane.tasks[0]!, { state: 'Todo', startedAt: null, startedBy: null });
    await save(popup(box(2, 'Button', 0, 90)));
    expect((await listed())[0].work).toMatchObject({ state: 'Todo', taken: null });
    expect((await load()).isChangedForTask).toBe(false);
    plane.start('ben');
    await later();
    expect((await refreshed())[0].work.taken).toMatchObject({ by: ['ben'], version: 2 });
  });

  it('is worked out again when Plane corrects when the task was started', async () => {
    const code = await linkTo();
    await save(popup(box(2, 'Button', 0, 90)));
    // Plane has the new state already, but still names the time when the task was made.
    plane.start('dev', new Date(Date.now() - DAY_MS));
    const startedAt = new Date().toISOString();
    await save(popup(box(2, 'Button', 0, 60)));
    expect((await listed())[0].work.taken.version).toBe(1);
    // Nobody asks for days, and the old versions go in the meantime.
    await libraryAt(Date.now() + 2 * DAY_MS, 1).versions.prune();
    expect([await numbers(), await keptNumbers()]).toEqual([[3], [1, 2]]);
    plane.tasks[0]!.startedAt = startedAt;
    await later();
    expect((await refreshed())[0].work.taken.version).toBe(2);
    expect(await lines(code)).toEqual(['picture | Popup / Button']);
  });

  it("is nobody's while the task is cancelled, and the same one after that", async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    Object.assign(plane.tasks[0]!, { state: 'Cancelled', stateGroup: 'cancelled' });
    await save(popup(box(2, 'Button', 0, 90)));
    expect((await listed())[0].work).toMatchObject({ state: 'Cancelled', taken: null });
    expect((await load()).isChangedForTask).toBe(false);
    expect((await send(code)).body.error).toBe('not_taken');
    // The address in an older comment still works.
    expect((await changes(code)).status).toBe(200);
    Object.assign(plane.tasks[0]!, { state: 'In Progress', stateGroup: 'started' });
    await later();
    expect((await refreshed())[0].work.taken.version).toBe(1);
    expect((await load()).isChangedForTask).toBe(true);
  });

  it('does not name the automations of Plane as a person', async () => {
    await linkTo();
    plane.start('Plane');
    expect((await refreshed())[0].work).toMatchObject({ taken: { by: [], version: 1 }, tells: [] });
  });

  it('leaves out a version that was only kept next to the others', async () => {
    const first = psd.hash;
    await save(popup(box(2, 'Button', 0, 90)));
    const body = { hash: await store(file(box(9, 'Mine', 0))), base: first, older: [] };
    expect((await call(art, 'POST', `/psds/${psd.id}/versions`, body)).body.version).toMatchObject({
      ...{ number: 3, isConflict: true },
    });
    plane.start('dev');
    await linkTo();
    expect((await refreshed())[0].work.taken.version).toBe(2);
  });

  it('is the one before the oldest that is left, when nobody noted it in time', async () => {
    const code = await linkTo();
    plane.start('dev');
    await save(popup(box(2, 'Button', 0, 90)));
    await sql`UPDATE plane_links SET taken_version = NULL, taken_at = NULL`;
    await sql`DELETE FROM psd_versions WHERE number = 1`;
    await later();
    expect((await refreshed())[0].work.taken.version).toBe(1);
    expect((await changes(code)).body).toMatchObject({
      isKnown: false,
      changes: [],
      fromVersion: 1,
    });
  });
});

describe('asking Plane', () => {
  it('happens once a minute for everybody together', async () => {
    await linkTo();
    await Promise.all([refreshed(), refreshed(dev), refreshed(ben)]);
    await refreshed();
    expect(statusCalls()).toHaveLength(1);
    await listed();
    expect(statusCalls()).toHaveLength(1);
    await later();
    await refreshed(dev);
    expect(statusCalls()).toHaveLength(2);
    expect(statusCalls()[1]!.header).toBe('dev');
  });

  it.each([
    ['off the net', { status: 502, body: 'Bad gateway' }],
    ['busy', BUSY],
    ['refusing this person', { status: 403, body: { error: 'user_unknown' } }],
    ['hiding the task from this person', { status: 404, body: { error: 'not_found' } }],
    ['talking nonsense', { status: 200, body: { task: { state: 7 } } }],
  ])(
    'leaves what is known when Plane is %s, and is not tried again at once',
    async (_name, answer) => {
      await linkTo();
      plane.start('dev');
      const before = (await refreshed())[0].work;
      await later();
      plane.answer = answer;
      plane.calls.length = 0;
      expect((await refreshed(dev))[0].work.taken).toEqual(before.taken);
      await refreshed(dev);
      expect(plane.calls).toHaveLength(1);
      // Somebody else may get an answer.
      plane.answer = undefined;
      await refreshed(ben);
      expect(plane.calls).toHaveLength(2);
    },
  );

  it('keeps nobody waiting when Plane is silent', async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    plane.answer = 'silent';
    const started = Date.now();
    await save(popup(box(2, 'Button', 0, 90)));
    expect((await listed())[0].work.taken.version).toBe(1);
    expect((await load()).isChangedForTask).toBe(true);
    expect((await changes(code)).body.changes).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(9000);
  });

  it('hides everything with a Plane that is too old, and remembers for a newer one', async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(popup(box(2, 'Button', 0, 90)));
    plane.isOld = true;
    // It knows the address for removing a link, and says that it is not for this.
    expect((await send(code)).body).toMatchObject({ error: 'unsupported' });
    await later();
    expect(await refreshed()).toMatchObject([{ code, isConfirmed: true, work: null }]);
    expect((await load()).isChangedForTask).toBe(false);
    expect(plane.comments).toEqual([]);
    plane.isOld = false;
    expect((await refreshed(dev))[0].work.taken.version).toBe(1);
    expect((await load()).isChangedForTask).toBe(true);
  });

  it.each([
    [405, 'invalid_request'],
    [404, 'Page not found.'],
  ])('takes %s %s as too old from the start', async (status, error) => {
    await linkTo();
    plane.answer = { status, body: { error } };
    expect((await refreshed())[0].work).toBeNull();
  });

  it('is left out while Plane is off or another workspace is connected', async () => {
    await linkTo();
    plane.start('dev');
    await refreshed();
    await save(popup(box(2, 'Button', 0, 90)));
    expect((await load()).isChangedForTask).toBe(true);
    plane.workspaceId = OTHER_WORKSPACE_ID;
    await call(admin, 'PUT', '/plugins/plane', { address: plane.address, key: PLANE_KEY });
    expect((await load()).isChangedForTask).toBe(false);
    await call(admin, 'DELETE', '/plugins/plane');
    expect((await load()).isChangedForTask).toBe(false);
    expect(await refreshed()).toEqual([]);
  });
});

describe('what changed', () => {
  const taken = async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    return code;
  };

  it('is nothing after a plain save', async () => {
    const code = await taken();
    await save(popup(box(2, 'Button', 0), box(3, 'Icon', 20)));
    expect((await changes(code)).body).toMatchObject({
      ...{ fromVersion: 1, toVersion: 2, isKnown: true, changes: [], pictures: [], more: 0 },
    });
  });

  it('comes from real files, with words, looks and places', async () => {
    const font = 'Inter';
    const word = (text: string) => makeText(5, text, { x: 0, y: 18, font, size: 8 });
    const shadow = {
      dropShadow: [{ enabled: true, size: { units: 'Pixels', value: 2 }, opacity: 1 }],
    };
    await save(
      ...[
        word('Buy'),
        popup(box(2, 'Button', 0), box(3, 'Icon', 20)),
        box(4, 'Glow', 40),
        box(6, 'Old', 60),
      ],
    );
    const code = await taken();
    await save(
      ...[word('Buy now'), popup(box(2, 'Button', 0, 90), box(3, 'Icon', 25))],
      box(4, 'Glow', 40, 200, { effects: shadow as MadeLayer['effects'] }),
      box(7, 'New', 60, 10, { hidden: true }),
    );
    expect(await lines(code)).toEqual([
      'text | Buy now | “Buy” → “Buy now”',
      'picture | Popup / Button',
      'added | New | 10 × 10 at x 60, y 0',
      'removed | Old',
      'moved | Popup / Icon | x 20, y 0 → x 25, y 0',
      'look | Glow | Effects or mask',
    ]);
    const { body } = await changes(code);
    expect(body.pictures).toHaveLength(3);
    // The old picture of what is gone can still be seen.
    const old = body.changes[3].before.hash as string;
    const url = `/api/psds/${psd.id}/pictures/${old}?v=${old}&of=${body.fromHash}`;
    expect((await app.inject({ url, headers: { cookie: dev.cookie } })).statusCode).toBe(200);
  });

  it('is about what a comment said, once nothing is left to do', async () => {
    const code = await taken();
    await save(popup(box(2, 'Button', 0, 90), box(3, 'Icon', 20)));
    await replaced(code);
    expect(await lines(code)).toEqual([]);
    expect(await lines(code, 1)).toEqual(['picture | Popup / Button']);
    await save(popup(box(2, 'Button', 0, 90), box(3, 'Icon', 30)));
    expect(await lines(code, 1)).toEqual(['moved | Popup / Icon | x 20, y 0 → x 30, y 0']);
  });

  it('is not there before somebody started, nor for a link that is gone', async () => {
    const code = await linkTo();
    expect((await changes(code)).body.error).toBe('not_taken');
    expect((await changes('nothere')).status).toBe(404);
    expect((await call({ ...dev, cookie: '' }, 'GET', `/plane-links/${code}/changes`)).status).toBe(
      401,
    );
  });
});

describe('telling the developer', () => {
  /** Version 2 has another button, and somebody works with version 1. */
  const changed = async () => {
    const code = await linkTo();
    plane.tasks[0]!.assignees = [planePerson('dev')];
    plane.start('dev');
    await refreshed();
    await save(popup(box(2, 'Button', 0, 90), box(3, 'Icon', 20)));
    return code;
  };

  it('writes one comment with the list, the words and the address', async () => {
    const code = await changed();
    expect((await load()).isChangedForTask).toBe(true);
    expect(await send(code, { note: '  Only the button \n' })).toEqual({
      status: 200,
      body: { told: ['dev'] },
    });
    expect(plane.comments).toMatchObject([
      {
        ...{ author: 'art', url: `${SHARE}/s/${code}?from=1`, name: 'Shop.psd' },
        ...{ fromVersion: 1, toVersion: 2, note: 'Only the button', more: 0 },
        changes: [{ kind: 'picture', layer: 'Popup / Button', detail: '' }],
      },
    ]);
    const [{ work }] = await listed();
    const { id } = plane.comments[0]!;
    const url = `https://plane.example.com/example/browse/EX-42/#comment-${id}`;
    expect(work.sent).toMatchObject({ version: 2, url });
    // It does not move the version that somebody has.
    expect(work.taken.version).toBe(1);
    expect((await load()).isChangedForTask).toBe(false);
  });

  it('can be done again for the next version, about everything since the one in use', async () => {
    const code = await changed();
    await send(code);
    await save(popup(box(2, 'Button', 0, 90), box(3, 'Icon', 30)));
    expect((await load()).isChangedForTask).toBe(true);
    await send(code);
    expect(
      plane.comments.map(({ fromVersion, toVersion, changes: all }) => [
        fromVersion,
        toVersion,
        all.length,
      ]),
    ).toEqual([
      [1, 2, 1],
      [1, 3, 2],
    ]);
    expect(plane.comments[0]!.id).not.toBe(plane.comments[1]!.id);
  });

  it('makes one comment however often it is pressed', async () => {
    const code = await changed();
    const answers = await Promise.all([send(code), send(code), send(code)]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect((await send(code)).status).toBe(200);
    expect(plane.comments).toHaveLength(1);
  });

  it('makes one comment when the answer gets lost, at once or for good', async () => {
    const code = await changed();
    plane.script = ['lose'];
    expect((await send(code)).body).toEqual({ told: ['dev'] });
    expect(plane.comments).toHaveLength(1);

    await save(popup(box(2, 'Button', 0, 60), box(3, 'Icon', 20)));
    plane.script = ['lose', 'drop'];
    expect(await send(code)).toMatchObject({ status: 502, body: { error: 'no_answer' } });
    expect((await load()).isChangedForTask).toBe(true);
    expect((await send(code)).status).toBe(200);
    expect(plane.comments).toHaveLength(2);
    expect(
      new Set(
        changeCalls()
          .slice(2)
          .map(({ body }) => JSON.parse(body).id),
      ).size,
    ).toBe(1);
  });

  it.each([
    ['not_allowed', { status: 403, body: { error: 'not_allowed' } }, 403],
    ['plane_busy', BUSY, 429],
    ['invalid_key', { status: 401, body: { error: 'invalid_key' } }, 400],
    ['unsupported', { status: 404, body: { error: 'Page not found.' } }, 409],
  ])('says why Plane refuses: %s', async (error, answer, status) => {
    const code = await changed();
    plane.script = [answer];
    expect(await send(code)).toMatchObject({ status, body: { error } });
    expect(await sql`SELECT * FROM plane_changes`).toEqual([]);
    expect((await send(code)).status).toBe(200);
  });

  it('needs words when nothing can be seen, and is not for an older page', async () => {
    const code = await changed();
    expect((await send(code, { toVersion: 1 })).body.error).toBe('changed');
    await save(popup(box(2, 'Button', 0), box(3, 'Icon', 20)));
    expect((await send(code, { note: ' ' })).body.error).toBe('nothing_to_send');
    expect((await send(code, { note: 'x'.repeat(2001) })).status).toBe(400);
    expect((await send(code, { note: 'Same as before' })).status).toBe(200);
    expect(plane.comments).toMatchObject([{ note: 'Same as before', changes: [] }]);
  });

  it('sends the first fifty changes and counts the others', async () => {
    const many = (red: number) =>
      Array.from({ length: 60 }, (_, index) => box(10 + index, `L\u0007${index}`, index, red));
    await save(...many(10));
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(...many(99));
    expect((await send(code)).status).toBe(200);
    const [{ changes: sent, more }] = plane.comments as [(typeof plane.comments)[number]];
    expect([sent.length, more]).toEqual([50, 11]);
    expect(sent[0]).toEqual({
      ...{ kind: 'other', layer: 'Most of the file is new', detail: '60 of 60 layers' },
    });
    expect(sent[1]!.layer).toBe('L 59');
  });
});

describe('choosing what is sent', () => {
  const RED = popup(box(2, 'Button', 0, 90), box(3, 'Icon', 20, 90), box(4, 'Star', 40, 90));
  /** Three pictures are new in version 3, and somebody works with version 2. */
  const changed = async () => {
    await save(popup(box(2, 'Button', 0), box(3, 'Icon', 20), box(4, 'Star', 40)));
    await linkTo();
    plane.start('dev');
    const [{ code }] = await refreshed();
    await save(RED);
    expect(await lines(code)).toEqual([
      'picture | Popup / Star',
      'picture | Popup / Icon',
      'picture | Popup / Button',
    ]);
    return code as string;
  };
  const chosenIn = async (code: string, from?: number) =>
    (await changes(code, dev, from)).body.chosen;

  it('leaves the others out of the comment and says which ones they were', async () => {
    const code = await changed();
    expect(await chosenIn(code)).toBeNull();
    expect((await send(code, { chosen: [2, 0, 2] })).status).toBe(200);
    expect(plane.comments).toMatchObject([{ more: 0 }]);
    expect(plane.comments[0]!.changes.map(({ layer }) => layer)).toEqual([
      'Popup / Star',
      'Popup / Button',
    ]);
    expect(await chosenIn(code)).toEqual([0, 2]);
    // It is still the answer once the developer has replaced them and opens the comment again.
    await replaced(code);
    expect([await chosenIn(code), await chosenIn(code, 2)]).toEqual([null, [0, 2]]);
    // The next version has not been sent.
    await save(popup(box(2, 'Button', 0, 60)));
    expect(await chosenIn(code)).toBeNull();
  });

  it('stays with what was chosen for later versions until the developer replaced it', async () => {
    const code = await changed();
    await send(code, { chosen: [0] });
    await save(popup(box(2, 'Button', 0, 60), box(3, 'Icon', 20, 60), box(4, 'Star', 60)));
    const layersOf = async () => {
      const { chosen, changes: all } = (await changes(code, dev)).body;
      return chosen?.map((at: number) => all[at].layer);
    };
    const all = (await changes(code)).body.changes.map(({ layer }: any) => layer);
    const first = await layersOf();
    expect(first).toHaveLength(1);
    // Nothing of this version was sent so far.
    const other = all.findIndex((layer: string) => !first.includes(layer));
    await send(code, { fromVersion: 2, chosen: [other] });
    expect((await layersOf()).sort()).toEqual([...first, all[other]].sort());

    await replaced(code);
    await save(popup(box(2, 'Button', 0, 30)));
    expect(await chosenIn(code)).toBeNull();
  });

  it('can be nothing with a note, and not without one', async () => {
    const code = await changed();
    expect(await send(code, { chosen: [] })).toMatchObject({
      ...{ status: 400, body: { error: 'nothing_to_send' } },
    });
    expect((await send(code, { chosen: [], note: 'Look at the shop' })).status).toBe(200);
    expect(plane.comments).toMatchObject([{ note: 'Look at the shop', changes: [], more: 0 }]);
    expect(await chosenIn(code)).toEqual([]);
  });

  it.each([
    ['a position that is not there', { chosen: [0, 3] }, 400, 'invalid_request'],
    ['a position that is none', { chosen: [-1] }, 400, 'invalid_request'],
    ['no choice', { chosen: undefined }, 400, 'invalid_request'],
    ['a list from another older version', { fromVersion: 1 }, 409, 'changed'],
    ['a list from no older version', { fromVersion: undefined }, 400, 'invalid_request'],
  ])('is refused with %s', async (_name, body, status, error) => {
    const code = await changed();
    expect(await send(code, body)).toMatchObject({ status, body: { error } });
    expect(changeCalls()).toEqual([]);
  });

  it('shows everything that was sent before there was a choice', async () => {
    const code = await changed();
    await send(code);
    await sql`UPDATE plane_changes SET chosen = NULL`;
    expect(await chosenIn(code)).toBeNull();
  });

  it('stays what the comment says when somebody chooses again after a lost answer', async () => {
    const code = await changed();
    plane.script = ['lose', 'drop'];
    expect((await send(code, { chosen: [0] })).status).toBe(502);
    expect((await send(code, { chosen: [1, 2] })).status).toBe(200);
    expect(plane.comments).toHaveLength(1);
    expect(plane.comments[0]!.changes).toHaveLength(1);
    expect(await chosenIn(code)).toEqual([0]);
  });

  it('is the later one when the first try never arrived', async () => {
    const code = await changed();
    plane.script = ['drop', 'drop'];
    expect((await send(code, { chosen: [0] })).status).toBe(502);
    expect((await send(code, { chosen: [1, 2] })).status).toBe(200);
    expect(plane.comments[0]!.changes).toHaveLength(2);
    expect(await chosenIn(code)).toEqual([1, 2]);
  });
});

describe('the task of whoever does the work', () => {
  /** The PSD is linked to a task that is done, and another one goes on from there. */
  const design = () => plane.tasks[0]!;
  const build = () => plane.tasks[1]!;
  const NEW_BUTTON = popup(box(2, 'Button', 0, 90), box(3, 'Icon', 20));
  beforeEach(() => {
    Object.assign(design(), {
      ...{ state: 'Done', stateGroup: 'completed', assignees: [planePerson('art')] },
      ...{ startedAt: new Date(Date.now() - DAY_MS).toISOString(), startedBy: planePerson('art') },
      blocks: ['EX-43'],
    });
    build().assignees = [planePerson('dev')];
  });

  it('gets the comment, and is named', async () => {
    const code = await linkTo();
    plane.start('dev', new Date(), 'EX-43');
    const url = 'https://plane.example.com/example/browse/EX-43/';
    expect(await refreshed()).toMatchObject([
      {
        ...{ code, key: 'EX-42' },
        work: {
          task: { key: 'EX-43', name: 'Draw the gift box', url },
          ...{ state: 'In Progress', taken: { by: ['dev'], version: 1 }, tells: ['dev'] },
        },
      },
    ]);
    await save(NEW_BUTTON);
    expect((await load()).isChangedForTask).toBe(true);
    expect((await send(code)).body).toEqual({ told: ['dev'] });
    expect(plane.comments).toMatchObject([{ taskId: OTHER_TASK_ID }]);
    expect(JSON.parse(changeCalls()[0]!.body).taskId).toBe(OTHER_TASK_ID);
    expect((await load()).isChangedForTask).toBe(false);
  });

  it('counts from when it was started, also when it is made later than the link', async () => {
    design().blocks = [];
    await linkTo();
    expect((await refreshed())[0].work).toMatchObject({ task: { key: 'EX-42' }, tells: [] });
    await save(NEW_BUTTON);
    design().blocks = ['EX-43'];
    await later();
    expect((await refreshed())[0].work).toMatchObject({ task: { key: 'EX-43' }, taken: null });
    await save(popup(box(2, 'Button', 0, 60)));
    expect((await load()).isChangedForTask).toBe(false);
    plane.start('dev', new Date(), 'EX-43');
    await save(popup(box(2, 'Button', 0, 30)));
    expect((await listed())[0].work.taken).toMatchObject({ by: ['dev'], version: 3 });
    expect((await load()).isChangedForTask).toBe(true);
  });

  it('counts once when the PSD is linked to both tasks', async () => {
    const [first, second] = [await linkTo(), await linkTo(GIFT)];
    plane.start('dev', new Date(), 'EX-43');
    await refreshed();
    await save(NEW_BUTTON);
    const works = async () => (await listed()).map(({ work }: any) => work && work.sent?.version);
    expect(await works()).toEqual([null, undefined]);
    await send(second);
    expect(await works()).toEqual([null, 2]);
    expect((await load()).isChangedForTask).toBe(false);
    // A page that was open since before cannot send it again either.
    expect(await send(first)).toMatchObject({ status: 200, body: { told: [] } });
    expect(plane.comments).toHaveLength(1);
    // A comment with the address of the other link leads to the one that counts.
    for (const code of [first, second])
      expect((await call(dev, 'GET', `/short-links/${code}`)).body).toEqual({
        ...{ psdId: psd.id, code: second },
      });
    expect((await changes(second)).body.chosen).toEqual([0]);

    await save(popup(box(2, 'Button', 0, 60), box(3, 'Icon', 20)));
    expect((await load()).isChangedForTask).toBe(true);
    // Sent for the link that does not count.
    await send(first);
    expect(await works()).toEqual([null, 3]);
    expect((await load()).isChangedForTask).toBe(false);
  });

  it('counts for the oldest link when none is on the task itself', async () => {
    const id = 'c5555555-5555-4555-8555-555555555555';
    plane.tasks.push({ ...design(), id, key: 'EX-44', name: 'Draw the shop' });
    await linkTo({ taskId: id, taskKey: 'EX-44', taskName: 'Draw the shop' });
    await linkTo();
    plane.start('dev', new Date(), 'EX-43');
    expect((await refreshed()).map(({ work }: any) => work?.task.key)).toEqual([
      'EX-43',
      undefined,
    ]);
  });

  it('is told of nothing by the person who does it', async () => {
    design().blocks = [];
    await linkTo();
    await refreshed();
    await save(NEW_BUTTON);
    expect((await listed())[0].work).toMatchObject({ taken: { by: ['art'] }, tells: [] });
    const chips = async (who: Person) =>
      (await call(who, 'GET', `/projects/${folder}/psds`)).body.psds.map(
        (each: Psd) => each.isChangedForTask,
      );
    plane.calls.length = 0;
    expect([await chips(art), await chips(ben)]).toEqual([[false], [true]]);
    expect(plane.calls).toEqual([]);
  });

  it('is the linked one for a Plane that does not know better', async () => {
    plane.isOnlyAboutLinked = true;
    design().assignees = [planePerson('dev')];
    const code = await linkTo();
    expect((await refreshed())[0].work.task.key).toBe('EX-42');
    await save(NEW_BUTTON);
    expect((await send(code)).status).toBe(200);
    expect(plane.comments).toMatchObject([{ taskId: TASK_ID }]);
  });

  it('is left to Plane while only an older answer is known', async () => {
    const code = await linkTo();
    plane.start('dev', new Date(), 'EX-43');
    await refreshed();
    await save(NEW_BUTTON);
    await sql`UPDATE plane_links SET task_status = task_status - 'id' - 'key' - 'name' - 'url'`;
    expect((await listed())[0].work.task).toMatchObject({ key: 'EX-42', name: SHOP.taskName });
    expect((await send(code)).status).toBe(200);
    expect(plane.comments).toMatchObject([{ taskId: OTHER_TASK_ID }]);
  });

  it('says so when it is gone for the person who sends', async () => {
    const code = await linkTo();
    plane.start('dev', new Date(), 'EX-43');
    await refreshed();
    await save(NEW_BUTTON);
    design().blocks = [];
    expect(await send(code)).toMatchObject({ status: 404, body: { error: 'not_found' } });
    expect(plane.comments).toEqual([]);
  });
});

describe('replacing', () => {
  it('moves the version in use to the one that was looked at, and tells everybody', async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(popup(box(2, 'Button', 0, 90), box(3, 'Icon', 20)));
    await save(popup(box(2, 'Button', 0, 60), box(3, 'Icon', 20)));
    plane.calls.length = 0;
    expect((await replaced(code, 2)).status).toBe(200);
    expect((await listed())[0].work.replaced).toMatchObject({ by: 'dev', version: 2 });
    expect(plane.calls).toEqual([]);
    // Version 3 came while somebody worked on version 2.
    expect((await load()).isChangedForTask).toBe(true);
    await replaced(code, 3, ben);
    await replaced(code, 1);
    expect((await listed())[0].work.replaced).toMatchObject({ by: 'ben', version: 3 });
    expect((await load()).isChangedForTask).toBe(false);
    expect((await replaced(code, 9)).status).toBe(404);
    // The answer of Plane has not changed, and does not take that back.
    await later();
    expect((await refreshed())[0].work.replaced.version).toBe(3);
  });

  it('counts for each task on its own', async () => {
    const shop = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(popup(box(2, 'Button', 0, 90), box(3, 'Icon', 20)));
    const gift = await linkTo(GIFT);
    plane.start('ben', new Date(), 'EX-43');
    await refreshed();
    const versions = async () =>
      (await listed()).map(({ work }: any) => (work.replaced ?? work.taken).version);
    expect(await versions()).toEqual([1, 2]);
    await save(popup(box(2, 'Button', 0, 60), box(3, 'Icon', 20)));
    await send(gift);
    expect((await load()).isChangedForTask).toBe(true);
    await send(shop);
    expect((await load()).isChangedForTask).toBe(false);
    expect(plane.comments.map(({ taskId, fromVersion }) => [taskId, fromVersion])).toEqual([
      [OTHER_TASK_ID, 2],
      [TASK_ID, 1],
    ]);
    await replaced(shop);
    expect(await versions()).toEqual([3, 2]);
  });
});

describe('who may do it', () => {
  it.each<[Role | null | undefined, string, number, number, number]>([
    ['editor', 'art', 200, 200, 200],
    ['viewer', 'art', 200, 403, 200],
    [null, 'art', 404, 404, 404],
    [undefined, 'dev', 200, 403, 200],
    [undefined, 'lead', 200, 200, 200],
  ])('as %s with the role %s', async (role, teamRole, look, tell, replace) => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(popup(box(2, 'Button', 0, 90), box(3, 'Icon', 20)));
    await call(admin, 'PATCH', `/admin/users/${ben.id}`, { role: teamRole });
    roleOfBen = role;
    const statuses = [
      await changes(code, ben),
      await send(code, {}, ben),
      await replaced(code, 2, ben),
    ];
    expect(statuses.map(({ status }) => status)).toEqual([look, tell, replace]);
    await call(admin, 'PATCH', `/admin/users/${ben.id}`, { role: 'art' });
  });
});

describe('cleaning up old versions', () => {
  const states = [90, 60, 30].map((red) => popup(box(2, 'Button', 0, red), box(3, 'Icon', 20)));
  const NEW_BUTTON = ['picture | Popup / Button'];
  const old = () => Date.now() + 100 * DAY_MS;

  it('keeps the layers of the version in use, and nothing else of it', async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    const { hash } = psd;
    for (const state of states) await save(state);
    await libraryAt(old()).versions.prune();
    expect([await numbers(), await keptNumbers()]).toEqual([[4], [1]]);
    expect(await app.storage.head(blobKey(hash))).toBeUndefined();
    expect((await changes(code)).body).toMatchObject({
      fromVersion: 1,
      fromHash: null,
      isKnown: true,
    });
    expect(await lines(code)).toEqual(NEW_BUTTON);
    // Making all pictures again does not take that away.
    await libraryAt(old()).storage.removeAllDerived();
    expect(await lines(code)).toEqual(NEW_BUTTON);

    await replaced(code);
    await save(states[0]!);
    await libraryAt(old()).versions.prune();
    // Version 1 is of no use any more, and version 4 is what somebody has now.
    expect(await keptNumbers()).toContain(4);
    expect(await lines(code)).toEqual(NEW_BUTTON);
  });

  it('keeps them also when somebody picked another version', async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(states[0]!);
    const [{ id }] = (await call(admin, 'GET', `/psds/${psd.id}/versions`)).body;
    const path = `/psds/${psd.id}/versions/${id}/pick`;
    expect((await call(admin, 'POST', path, { newestId: id })).status).toBe(200);
    await libraryAt(Date.now() + 3 * DAY_MS + 60_000).versions.prune();
    expect([await numbers(), await keptNumbers()]).toEqual([[2], [1]]);
    expect(await lines(code)).toEqual(NEW_BUTTON);
  });

  it('keeps what may turn out to be in use, until Plane has said so', async () => {
    const code = await linkTo();
    await refreshed();
    plane.answer = { status: 502, body: '' };
    await save(states[0]!);
    plane.start('dev');
    await save(states[1]!);
    await save(states[2]!);
    // Nobody could ask since the first version.
    await libraryAt(Date.now() + 2 * DAY_MS, 1).versions.prune();
    expect([await numbers(), await keptNumbers()]).toEqual([[4], [1, 2, 3]]);
    plane.answer = undefined;
    await later();
    expect((await refreshed(dev))[0].work.taken.version).toBe(2);
    expect(await lines(code)).toEqual(NEW_BUTTON);
    // Until it is clear that this was not corrected either.
    await sql`UPDATE plane_links SET checked_at = checked_at + interval '1 hour'`;
    await libraryAt(Date.now() + 2 * DAY_MS, 1).versions.prune();
    expect(await keptNumbers()).toEqual([2]);
  });

  it('keeps nothing without a task, or once the link is removed', async () => {
    await save(states[0]!);
    await libraryAt(old()).versions.prune();
    expect([await numbers(), await keptNumbers()]).toEqual([[2], []]);
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(states[1]!);
    await libraryAt(old()).versions.prune();
    expect(await keptNumbers()).toEqual([2]);
    await call(art, 'DELETE', `/plane-links/${code}`);
    await libraryAt(old()).versions.prune();
    expect(await keptNumbers()).toEqual([]);
  });

  it('is done although a version cannot be read any more', async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    const { hash } = psd;
    await save(states[0]!);
    await app.storage.removeFolder(`derived/psd/${hash}`);
    await app.storage.remove(blobKey(hash));
    await libraryAt(old()).versions.prune();
    expect([await numbers(), await keptNumbers()]).toEqual([[2], [1]]);
    expect((await changes(code)).body).toMatchObject({ isKnown: false, fromVersion: 1 });
  });

  it('goes along with the file to another folder, to the trash and back, and away for good', async () => {
    const code = await linkTo();
    plane.start('dev');
    await refreshed();
    await save(states[0]!);
    await libraryAt(old()).versions.prune();
    const other = (await call(art, 'POST', '/projects', { name: 'Other' })).body.id;
    await call(art, 'POST', `/projects/${other}/moved`, { ids: [psd.id] });
    expect(await lines(code)).toEqual(NEW_BUTTON);

    await call(art, 'DELETE', `/psds/${psd.id}`);
    expect((await changes(code)).status).toBe(404);
    await libraryAt(old()).versions.prune();
    await call(art, 'POST', `/psds/${psd.id}/restore`);
    await ready();
    expect(await lines(code)).toEqual(NEW_BUTTON);

    await call(art, 'DELETE', `/psds/${psd.id}`);
    await libraryAt(old()).purge(new Date(Date.now() + 1000));
    expect([await keptNumbers(), [...(await sql`SELECT code FROM plane_links`)]]).toEqual([[], []]);
  });
});
