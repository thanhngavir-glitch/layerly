import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePsd } from '@design-studio/psd-io/samples';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { PROCESSING_TIMEOUT_MS, PsdLibrary, psdVersionSettings } from '../modules/psd-library/index.js';
import {
  BUSY,
  fakePlane,
  OTHER_TASK_ID,
  OTHER_WORKSPACE_ID,
  PLANE_KEY,
  PROJECT_ID,
  TASK_ID,
  WORKSPACE_ID,
} from './fake-plane.js';
import { emptyTables, openTestDatabase } from './test-database.js';

const SECRET = '0123456789abcdef'.repeat(4);
const SHARE = 'https://design.example.com';
const TIMEOUT = { timeout: 15_000, interval: 50 };
const UNCONFIRMED = {
  error: 'unconfirmed',
  message: 'Plane has not confirmed this link. Link it again or remove it.',
};
const SHOP = { taskId: TASK_ID, taskKey: 'typed-1', taskName: 'As the browser saw it' };
const GIFT = { taskId: OTHER_TASK_ID, taskKey: 'EX-43', taskName: 'Draw the gift box' };

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Row = {
  code: string;
  file_id: string | null;
  node_id: string | null;
  psd_id: string | null;
  task_id: string;
  task_key: string;
  task_name: string;
  task_url: string | null;
  plane_link_id: string | null;
  workspace_id: string;
};
type Link = {
  code: string;
  nodeId: string | null;
  isConfirmed: boolean;
  key: string;
  name: string;
  url: string | null;
};

let db: Database;
let sql: SqlClient;
let url = '';
let app: DesignStudioApp;
let plane: Awaited<ReturnType<typeof fakePlane>>;
let admin = '';
let member = '';
let log = '';
let answers = '';
let fileId = '';
let psdId = '';
let folder = '';
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-plane-links-'));
const config = () =>
  loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: url,
    DATA_DIR: dataDir,
    PLUGIN_KEY_SECRET: SECRET,
    PUBLIC_ORIGIN: SHARE,
  });

async function start(): Promise<void> {
  await app?.close();
  app = await buildApp({ config: config(), db, logStream: { write: (line) => void (log += line) } });
}
const call = async (method: Method, path: string, payload?: object, cookie = admin, headers = {}) => {
  const response = await app.inject({
    method,
    url: path,
    headers: { cookie, ...headers },
    ...(payload && { payload }),
  });
  answers += response.body;
  return { status: response.statusCode, body: response.json() as any };
};
const signUp = async (name: string, email = `${name}@example.com`) => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email, name, password: 'long enough' },
  });
  return String(response.headers['set-cookie']).split(';')[0]!;
};
const connect = () => call('PUT', '/api/plugins/plane', { address: plane.address, key: PLANE_KEY });
const newFile = async (cookie = admin) =>
  (await call('POST', '/api/files', { name: 'Game' }, cookie)).body.id as string;
const onFile = (file = fileId) => `/api/files/${file}/plane-links`;
const onPsd = (psd = psdId) => `/api/psds/${psd}/plane-links`;
const link = (task = SHOP, nodeId = '1@2', name = 'Shop screen', cookie = admin) =>
  call('POST', onFile(), { ...task, nodeId, name }, cookie);
const unlink = (code: string, cookie = admin) =>
  call('DELETE', `/api/plane-links/${code}`, undefined, cookie);
const listed = async (path = onFile()) => (await call('GET', path)).body.links as Link[];
const rows = async () => (await sql`SELECT * FROM plane_links ORDER BY created_at`) as unknown as Row[];
const routeCalls = () => plane.calls.filter(({ path }) => path !== '/api/v1/layerly/');
const nameSent = () => decodeURIComponent(routeCalls().at(-1)!.header!);
const sent = () => routeCalls().map(({ method, path }) => `${method} ${path.replace('/api/v1/layerly/', '')}`);
const POST_LINK = `POST tasks/${TASK_ID}/links/`;

/** A link that Plane has, and Layerly does not know that it has. */
async function unconfirmed(): Promise<string> {
  plane.script = ['lose', 'lose'];
  expect((await link()).body).toEqual(UNCONFIRMED);
  return (await rows())[0]!.code;
}

beforeAll(async () => {
  ({ db, sql, url } = await openTestDatabase('design_studio_plane_links_test'));
});
beforeEach(async () => {
  log = '';
  answers = '';
  await emptyTables(sql, 'users', 'projects', 'plane_connection');
  plane = await fakePlane();
  await start();
  admin = await signUp('admin');
  member = await signUp('member');
  await connect();
  fileId = await newFile();
  folder = (await call('POST', '/api/projects', { name: 'Events' })).body.id;
  const content = Buffer.from(makePsd(4, 4, []));
  const stored = await app.inject({
    method: 'POST',
    url: '/api/blobs',
    headers: { cookie: admin, 'content-type': 'application/octet-stream' },
    payload: content,
  });
  psdId = (await call('POST', `/api/projects/${folder}/psds`, { name: 'Banner.psd', hash: stored.json().hash }))
    .body.id;
});
afterEach(async () => {
  await plane.close();
  expect(log).not.toContain('made-up-key');
  expect(answers).not.toContain('made-up-key');
});
afterAll(async () => {
  await app?.close();
  await closeDatabase(sql);
});

describe('projects and tasks', () => {
  const projects = (cookie = admin, headers = {}) =>
    call('GET', '/api/plane/projects', undefined, cookie, headers);
  const tasks = (search = '', project = PROJECT_ID) =>
    call('GET', `/api/plane/projects/${project}/tasks?search=${encodeURIComponent(search)}`);

  it('come from Plane, which gets the key and the name of the person', async () => {
    expect((await projects()).body).toEqual({ projects: [plane.project] });
    expect((await tasks()).body.tasks).toHaveLength(2);
    expect((await tasks('gift box')).body).toEqual({
      tasks: [
        {
          id: OTHER_TASK_ID,
          key: 'EX-43',
          name: 'Draw the gift box',
          state: 'Todo',
          url: 'https://plane.example.com/example/browse/EX-43/',
        },
      ],
    });
    expect(plane.requests.slice(1).every(({ key }) => key === PLANE_KEY)).toBe(true);
    expect(routeCalls().map(({ header }) => header)).toEqual(['admin', 'admin', 'admin']);
  });

  it('are found by a search whose accents are typed apart from their letters', async () => {
    const name = 'Thiết kế cửa hàng'.normalize('NFC');
    plane.tasks[1]!.name = name;
    const response = await tasks(name.normalize('NFD'));
    expect(response.body.tasks.map(({ id }: { id: string }) => id)).toEqual([OTHER_TASK_ID]);
    const asked = new URL(routeCalls().at(-1)!.path, plane.address).searchParams.get('search');
    expect(asked).toBe(name);
  });

  it.each(['minh.nguyen', 'Nguyễn Văn Đức', 'Lan 100% of  Đạt'])(
    'are asked for in the name of the session, written so that a header can hold it: %s',
    async (name) => {
      const cookie = await signUp(name, 'person@example.com');
      for (const stored of [name.normalize('NFC'), name.normalize('NFD').toUpperCase()]) {
        plane.members = [stored];
        const response = await projects(cookie, { 'x-plane-user-name': 'admin' });
        expect(response.status).toBe(200);
        expect(routeCalls().at(-1)!.header).toBe(encodeURIComponent(name.normalize('NFC')));
      }
    },
  );

  it('are asked for by name also for somebody who signs in with VTC, and the VTC ID stays here', async () => {
    const vtcUserId = '900000000000000017';
    const result = await app.auth.signInWithVtc({ vtcUserId, email: 'vtc.person@example.com' });
    if ('error' in result) throw new Error(result.error);
    const cookie = `design_studio_session=${result.token}`;
    plane.members = ['vtc.person'];
    expect((await projects(cookie)).status).toBe(200);
    expect((await call('POST', onFile(), { ...SHOP, nodeId: '1@2', name: 'Shop' }, cookie)).status).toBe(200);
    expect(nameSent()).toBe('vtc.person');
    expect(JSON.stringify(plane.calls)).not.toContain(vtcUserId);
  });

  const NAME = 'admin';
  it.each([
    ['invalid_key', { status: 401, body: { error: 'invalid_key' } }, 400, 'Plane does not accept the key of Layerly any more. Ask an admin to connect Plane again.'],
    ['user_unknown', { status: 403, body: { error: 'user_unknown' } }, 403, `Plane has no member with the name “${NAME}”. Your name in Plane must be the same as in Layerly, and you must be a member of the workspace.`],
    ['user_ambiguous', { status: 403, body: { error: 'user_ambiguous' } }, 403, `More than one person in Plane has the name “${NAME}”, so Plane does not know who you are. Ask your Plane admin.`],
    ['not_allowed', { status: 403, body: { error: 'not_allowed' } }, 403, 'You do not have the right to do this in Plane.'],
    ['not_found', { status: 404, body: { error: 'not_found' } }, 404, 'Plane does not have this, or you cannot see it.'],
    ['not_found', { status: 404, body: { error: 'Page not found.' } }, 404, 'Plane does not have this, or you cannot see it.'],
    ['plane_busy', BUSY, 429, 'Plane is busy. Try again in a minute.'],
    ['invalid_request', { status: 400, body: { error: 'user_required' } }, 400, 'Plane did not accept this request.'],
    ['no_answer', { status: 500, body: 'Traceback: secret' }, 502, 'Plane did not answer. Try again in a moment.'],
    ['no_answer', { status: 200, body: { nothing: true } }, 502, 'Plane did not answer. Try again in a moment.'],
  ])('show the text for %s', async (error, answer, status, message) => {
    plane.answer = answer;
    for (const response of [await projects(), await tasks()])
      expect([response.status, response.body]).toEqual([status, { error, message }]);
    expect(answers).not.toContain('Traceback');
    expect(answers).not.toContain('RATE_LIMIT');
  });

  it('are not asked for when Plane is off', async () => {
    await call('DELETE', '/api/plugins/plane');
    plane.calls.length = 0;
    for (const response of [await projects(), await tasks(), await link(), await call('POST', onPsd(), SHOP)])
      expect([response.status, response.body]).toEqual([
        409,
        { error: 'plane_off', message: 'Plane is not connected.' },
      ]);
    expect(plane.calls).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('are not asked for with a project ID that is none', async () => {
    plane.calls.length = 0;
    for (const id of ['1', 'projects', `${PROJECT_ID}x`]) expect((await tasks('', id)).status).toBe(404);
    expect(plane.calls).toEqual([]);
  });

  it('are for signed-in people', async () => {
    expect((await projects('')).status).toBe(401);
  });
});

describe('linking', () => {
  it('keeps what Plane says about the task, and Plane gets the short link', async () => {
    let before: Row[] = [];
    plane.onCall = async () => void (before = await rows());
    const response = await link();
    const [row] = await rows();
    expect(before).toEqual([
      { ...row, task_key: 'typed-1', task_name: 'As the browser saw it', task_url: null, plane_link_id: null },
    ]);
    expect(row!.code).toMatch(/^[a-z0-9]{6}$/);
    expect(row).toMatchObject({
      file_id: fileId,
      node_id: '1@2',
      psd_id: null,
      task_id: TASK_ID,
      task_key: 'EX-42',
      task_name: 'Design the shop screen',
      task_url: 'https://plane.example.com/example/browse/EX-42/',
      plane_link_id: plane.links[0]!.id,
      workspace_id: WORKSPACE_ID,
    });
    expect([response.status, response.body]).toEqual([
      200,
      {
        code: row!.code,
        nodeId: '1@2',
        isConfirmed: true,
        key: 'EX-42',
        name: 'Design the shop screen',
        url: 'https://plane.example.com/example/browse/EX-42/',
      },
    ]);
    expect(plane.links).toMatchObject([{ url: `${SHARE}/s/${row!.code}`, name: 'Shop screen', kind: 'scene' }]);
    expect(await listed()).toEqual([response.body]);
    expect(await listed(onPsd())).toEqual([]);
  });

  it('takes the address of the request when the server has none of its own', async () => {
    await app.close();
    const settings = { NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir };
    const open = loadConfig({ ...settings, PLUGIN_KEY_SECRET: SECRET });
    app = await buildApp({ config: open, db });
    const body = { ...SHOP, nodeId: '1@2', name: 'Shop' };
    const response = await call('POST', onFile(), body, admin, { host: 'studio.local:4422' });
    expect(plane.links[0]!.url).toBe(`http://studio.local:4422/s/${response.body.code}`);
    await app.close();
    await start();
  });

  it('keeps no address that the browser sends', async () => {
    plane.script = [{ status: 500 }];
    await call('POST', onFile(), {
      ...SHOP,
      nodeId: '1@2',
      name: 'Shop',
      url: 'https://evil.example.com',
      taskUrl: 'https://evil.example.com',
    });
    expect(JSON.stringify(await rows())).not.toContain('evil');
  });

  it('works for a PSD, under the name that it has in the library', async () => {
    const response = await call('POST', onPsd(), { ...SHOP, name: 'Another name' });
    expect(response.body).toMatchObject({ nodeId: null, isConfirmed: true, key: 'EX-42' });
    expect(plane.links).toMatchObject([{ name: 'Banner.psd', kind: 'psd' }]);
    expect((await rows())[0]).toMatchObject({ psd_id: psdId, file_id: null, node_id: null });
    expect(await listed(onPsd())).toEqual([{ ...response.body, work: null }]);
  });

  it.each([
    ['', 'Untitled'],
    ['   ', 'Untitled'],
    ['a'.repeat(300), 'a'.repeat(255)],
    // Half of a sign that needs two places, or an accent without its letter, would be left over.
    [`${'a'.repeat(254)}😀bc`, `${'a'.repeat(254)}😀`],
    [`${'a'.repeat(254)}q\u0301`, 'a'.repeat(254)],
    ['😀'.repeat(300), '😀'.repeat(255)],
  ])('sends a name that Plane takes: %#', async (name, expected) => {
    expect((await link(SHOP, '1@2', name)).status).toBe(200);
    expect(plane.links[0]!.name).toBe(expected);
  });

  it('is one link however often the same task is chosen', async () => {
    const first = (await link()).body;
    plane.calls.length = 0;
    expect((await link()).body).toEqual(first);
    expect(plane.calls).toEqual([]);
    expect(await rows()).toHaveLength(1);
    expect((await link(GIFT)).body.code).not.toBe(first.code);
    expect((await link(SHOP, '3@4')).body.code).not.toBe(first.code);
    expect(plane.links).toHaveLength(3);
  });

  it('is one link when two people choose it at the same time', async () => {
    const both = await Promise.all([link(), link(SHOP, '1@2', 'Shop screen', member)]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    expect(both[0]!.body).toEqual(both[1]!.body);
    expect(await rows()).toHaveLength(1);
    expect(plane.links).toHaveLength(1);
  });

  it('is sent once more when the answer is lost', async () => {
    plane.script = ['lose'];
    expect((await link()).body).toMatchObject({ isConfirmed: true, key: 'EX-42' });
    expect(sent()).toEqual([POST_LINK, POST_LINK]);
    expect(plane.links).toHaveLength(1);
  });

  it.each([
    ['the answer is lost twice', ['lose', 'lose'] as const, 2],
    ['Plane has an error', [{ status: 500, body: 'error' }] as const, 1],
  ])('stays unconfirmed when %s, and can be confirmed later', async (_name, script, calls) => {
    plane.script = [...script];
    const response = await link();
    expect([response.status, response.body]).toEqual([502, UNCONFIRMED]);
    expect(sent()).toHaveLength(calls);
    const [row] = await rows();
    expect(row).toMatchObject({ plane_link_id: null, task_url: null });
    expect(await listed()).toEqual([
      { code: row!.code, nodeId: '1@2', isConfirmed: false, key: 'typed-1', name: 'As the browser saw it', url: null },
    ]);
    const again = await link();
    expect(again.body).toMatchObject({ code: row!.code, isConfirmed: true, key: 'EX-42' });
    expect(plane.links).toMatchObject([{ url: `${SHARE}/s/${row!.code}` }]);
    expect(plane.links).toHaveLength(1);
  });

  describe('after Layerly stopped between the answer of Plane and its own save', () => {
    const stopped = async () => {
      const code = (await link()).body.code as string;
      await sql`UPDATE plane_links SET plane_link_id = NULL, task_url = NULL`;
      await start();
      return code;
    };

    it('is finished by linking again', async () => {
      const code = await stopped();
      expect((await link()).body).toMatchObject({ code, isConfirmed: true });
      expect((await rows())[0]!.plane_link_id).toBe(plane.links[0]!.id);
      expect(plane.links).toHaveLength(1);
    });

    it('is cleaned by removing it', async () => {
      const code = await stopped();
      expect(await unlink(code)).toEqual({ status: 200, body: { ok: true } });
      expect([await rows(), plane.links]).toEqual([[], []]);
    });
  });

  it('tells the person when the last save fails, and remove then cleans both sides', async () => {
    await sql`ALTER TABLE plane_links ADD CONSTRAINT nothing_is_confirmed CHECK (plane_link_id IS NULL)`;
    try {
      const response = await link();
      expect([response.status, response.body]).toEqual([502, UNCONFIRMED]);
    } finally {
      await sql`ALTER TABLE plane_links DROP CONSTRAINT nothing_is_confirmed`;
    }
    const [row] = await rows();
    expect(row!.plane_link_id).toBeNull();
    expect(plane.links).toHaveLength(1);
    expect((await unlink(row!.code)).status).toBe(200);
    expect([await rows(), plane.links]).toEqual([[], []]);
  });

  const refusals = [
    ['400', { status: 400, body: { error: 'invalid_request' } }, 400],
    ['401', { status: 401, body: { error: 'invalid_key' } }, 400],
    ['403', { status: 403, body: { error: 'not_allowed' } }, 403],
    ['404', { status: 404, body: { error: 'not_found' } }, 404],
    ['429', BUSY, 429],
  ] as const;

  it.each(refusals)('leaves nothing behind after a clear %s', async (_name, answer, status) => {
    plane.script = [answer];
    expect((await link()).status).toBe(status);
    expect(await rows()).toEqual([]);
    expect(sent()).toHaveLength(1);
  });

  it.each(refusals)('keeps the row after a %s that follows a lost answer', async (_name, answer, status) => {
    plane.script = ['lose', answer];
    expect((await link()).status).toBe(status);
    expect(await rows()).toMatchObject([{ plane_link_id: null }]);
  });

  it('keeps the row of an earlier try after a clear refusal', async () => {
    await unconfirmed();
    plane.script = [{ status: 404, body: { error: 'not_found' } }];
    expect((await link()).status).toBe(404);
    expect(await rows()).toHaveLength(1);
  });

  it('keeps a row that somebody else confirmed while the first call was refused', async () => {
    plane.onCall = async ({ header }) => {
      if (header !== 'admin') return;
      plane.onCall = undefined;
      expect((await link(SHOP, '1@2', 'Shop screen', member)).status).toBe(200);
      plane.script = [{ status: 403, body: { error: 'not_allowed' } }];
    };
    expect((await link()).status).toBe(403);
    expect(await rows()).toMatchObject([{ plane_link_id: plane.links[0]!.id }]);
  });

  it('is not there when it was removed while the call was under way', async () => {
    let isFirst = true;
    plane.onCall = async () => {
      if (!isFirst) return;
      isFirst = false;
      expect((await unlink((await rows())[0]!.code, member)).status).toBe(200);
    };
    const response = await link();
    expect([response.status, response.body]).toEqual([
      409,
      { error: 'link_removed', message: 'Somebody removed this link meanwhile.' },
    ]);
    expect([await rows(), plane.links]).toEqual([[], []]);
  });

  it('needs the file or PSD to be there', async () => {
    const unknown = '00000000-0000-4000-8000-000000000000';
    await call('DELETE', `/api/psds/${psdId}`);
    plane.calls.length = 0;
    for (const path of [onFile(unknown), onFile('1'), onPsd(unknown), onPsd('1'), onPsd()]) {
      expect((await call('GET', path)).status, path).toBe(404);
      expect((await call('POST', path, { ...SHOP, nodeId: '1@2', name: 'x' })).status, path).toBe(404);
    }
    expect(plane.calls).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it.each([
    {},
    { ...SHOP, name: 'x' },
    { ...SHOP, nodeId: '', name: 'x' },
    { ...SHOP, nodeId: '1@2' },
    { ...SHOP, taskId: '../links', nodeId: '1@2', name: 'x' },
    { taskId: TASK_ID, nodeId: '1@2', name: 'x' },
  ])('refuses a body that does not say what to link: %#', async (body) => {
    plane.calls.length = 0;
    const response = await call('POST', onFile(), body);
    expect([response.status, response.body.error]).toEqual([400, 'invalid_request']);
    expect(plane.calls).toEqual([]);
  });
});

describe('removing', () => {
  const linked = async () => (await link()).body.code as string;

  it('removes the link in Plane and here, in the name of who removes it', async () => {
    const code = await linked();
    expect(await unlink(code, member)).toEqual({ status: 200, body: { ok: true } });
    expect(nameSent()).toBe('member');
    expect([await rows(), plane.links]).toEqual([[], []]);
    expect((await unlink(code)).status).toBe(404);
  });

  it('is left to Plane to decide, whoever linked', async () => {
    const code = await linked();
    plane.guests = ['member'];
    const response = await unlink(code, member);
    expect([response.status, response.body.error]).toEqual([403, 'not_allowed']);
    expect(await rows()).toHaveLength(1);
  });

  it.each([
    ['404', { status: 404, body: { error: 'not_found' } }, 200, 0],
    ['403', { status: 403, body: { error: 'not_allowed' } }, 403, 1],
    ['500', { status: 500 }, 502, 1],
    ['no answer', 'drop' as const, 502, 1],
  ])('after %s from Plane', async (_name, answer, status, left) => {
    const code = await linked();
    plane.script = [answer];
    expect((await unlink(code)).status).toBe(status);
    expect(await rows()).toHaveLength(left);
  });

  it('of an unconfirmed link sends the same link again to get its ID', async () => {
    const code = await unconfirmed();
    plane.calls.length = 0;
    expect((await unlink(code)).status).toBe(200);
    expect(JSON.parse(plane.calls[0]!.body)).toEqual({ url: `${SHARE}/s/${code}`, name: 'Untitled', kind: 'scene' });
    expect(sent()).toEqual([POST_LINK, expect.stringMatching(/^DELETE links\//)]);
    expect([await rows(), plane.links]).toEqual([[], []]);
  });

  it.each(['archived', 'deleted'] as const)(
    'drops an unconfirmed link whose task is %s and which Plane does not have',
    async (isHidden) => {
      plane.script = [{ status: 500 }];
      await link();
      plane.tasks[0]!.isHidden = isHidden;
      expect((await unlink((await rows())[0]!.code)).status).toBe(200);
      expect(await rows()).toEqual([]);
    },
  );

  it.each([
    ['400', { status: 400, body: { error: 'invalid_request' } }, 400],
    ['401', { status: 401, body: { error: 'invalid_key' } }, 400],
    ['403', { status: 403, body: { error: 'user_unknown' } }, 403],
    ['429', BUSY, 429],
    ['500', { status: 500 }, 502],
  ])('keeps an unconfirmed link when Plane answers %s to the link', async (_name, answer, status) => {
    const code = await unconfirmed();
    plane.script = [answer];
    expect((await unlink(code)).status).toBe(status);
    expect(await rows()).toHaveLength(1);
  });

  it('keeps an unconfirmed link when Plane does not answer', async () => {
    const code = await unconfirmed();
    plane.script = ['drop', 'drop'];
    expect((await unlink(code)).status).toBe(502);
    expect(await rows()).toHaveLength(1);
  });

  it('keeps a row when linking again finds the task gone', async () => {
    plane.script = [{ status: 500 }];
    await link();
    plane.tasks[0]!.isHidden = 'deleted';
    expect((await link()).status).toBe(404);
    expect(await rows()).toHaveLength(1);
  });

  it('is for signed-in people', async () => {
    const code = await linked();
    expect((await unlink(code, '')).status).toBe(401);
    expect((await unlink('nothere')).status).toBe(404);
  });
});

describe('the links of a file', () => {
  it('are hidden while Plane is off and come back with the same workspace', async () => {
    const code = (await link()).body.code as string;
    await call('DELETE', '/api/plugins/plane');
    expect((await call('GET', onFile())).body).toEqual({ isConnected: false, links: [] });
    await connect();
    expect((await call('GET', onFile())).body).toMatchObject({ isConnected: true, links: [{ code }] });
    // The same workspace under another address.
    const moved = await fakePlane();
    await call('PUT', '/api/plugins/plane', { address: moved.address, key: PLANE_KEY });
    expect(await listed()).toMatchObject([{ code }]);
    await moved.close();
  });

  it('of another workspace are hidden, and Plane is not asked to remove them', async () => {
    const code = (await link()).body.code as string;
    plane.workspaceId = OTHER_WORKSPACE_ID;
    await connect();
    expect(await listed()).toEqual([]);
    plane.calls.length = 0;
    const response = await unlink(code);
    expect([response.status, response.body]).toEqual([
      409,
      { error: 'other_workspace', message: 'This link belongs to another workspace of Plane.' },
    ]);
    expect(plane.calls).toEqual([]);
    expect(await rows()).toHaveLength(1);
  });

  it('are not copied with the file', async () => {
    await link();
    expect(await listed(onFile(await newFile()))).toEqual([]);
  });

  it('of a PSD are there again after restore, and go when the PSD is purged', async () => {
    await call('POST', onPsd(), SHOP);
    await call('DELETE', `/api/psds/${psdId}`);
    expect(await rows()).toHaveLength(1);
    await call('POST', `/api/psds/${psdId}/restore`);
    expect(await listed(onPsd())).toHaveLength(1);
    await call('DELETE', `/api/psds/${psdId}`);
    const settings = config();
    const library = new PsdLibrary({
      db,
      storage: app.storage,
      dataDir,
      limits: { memory: 2 ** 30, timeoutMs: PROCESSING_TIMEOUT_MS },
      ...psdVersionSettings(settings),
      log: { error: () => undefined },
    });
    await library.purge(new Date(Date.now() + 1000));
    expect(await rows()).toEqual([]);
  });

  it('are for signed-in people', async () => {
    for (const path of [onFile(), onPsd()]) expect((await call('GET', path, undefined, '')).status).toBe(401);
  });
});

describe('deleting a file', () => {
  const remove = () => call('DELETE', `/api/files/${fileId}`);

  it('removes each of its links in Plane, in the name of who deletes it', async () => {
    await link();
    await link(GIFT);
    plane.script = [{ status: 500 }];
    await link(SHOP, '3@4');
    plane.calls.length = 0;
    expect((await remove()).status).toBe(200);
    expect(await rows()).toEqual([]);
    await vi.waitFor(() => expect(sent().filter((each) => each.startsWith('DELETE'))).toHaveLength(3), TIMEOUT);
    expect(plane.links).toEqual([]);
    expect(new Set(plane.calls.map(({ header }) => header))).toEqual(new Set(['admin']));
  }, 20_000);

  it('leaves links of another workspace alone', async () => {
    await link();
    plane.workspaceId = OTHER_WORKSPACE_ID;
    await connect();
    plane.calls.length = 0;
    await remove();
    await new Promise((done) => setTimeout(done, 200));
    expect(plane.calls).toEqual([]);
  });

  it.each([
    ['off', async () => void (await call('DELETE', '/api/plugins/plane'))],
    ['refusing', async () => void (plane.answer = { status: 403, body: { error: 'user_unknown' } })],
    ['silent', async () => void (plane.answer = 'silent')],
    ['gone', async () => void (await plane.close())],
  ])('does not wait for a Plane that is %s', async (_name, change) => {
    await link();
    await change();
    const started = Date.now();
    expect((await remove()).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await rows()).toEqual([]);
  });

  it('logs a failure without the key or a name', async () => {
    await link();
    plane.answer = { status: 403, body: { error: 'user_unknown' } };
    await remove();
    // A silent Plane of an earlier test may still write its own line, so look for this one.
    const written = () => log.split('\n').find((each) => each.includes('"problem":"user_unknown"'));
    await vi.waitFor(() => expect(written()).toContain('plane_link_not_removed'), TIMEOUT);
    expect(written()).not.toContain('admin');
  }, 20_000);
});

describe('a short link', () => {
  const short = (code: string, cookie = admin) => call('GET', `/api/short-links/${code}`, undefined, cookie);

  it('points to the file with its scene, or to the PSD, also with Plane off', async () => {
    const scene = (await link()).body.code as string;
    const psd = (await call('POST', onPsd(), SHOP)).body.code as string;
    await call('DELETE', '/api/plugins/plane');
    expect(await short(scene, member)).toEqual({ status: 200, body: { fileId, nodeId: '1@2' } });
    expect(await short(psd)).toEqual({ status: 200, body: { psdId, code: psd } });
  });

  it('does not exist for a code that nobody has', async () => {
    expect((await short('nothere')).status).toBe(404);
  });

  it('says that the PSD was deleted', async () => {
    const code = (await call('POST', onPsd(), SHOP)).body.code as string;
    await call('DELETE', `/api/psds/${psdId}`);
    expect((await short(code)).status).toBe(410);
    await call('DELETE', `/api/projects/${folder}`);
    expect((await short(code)).status).toBe(410);
  });

  it('is for signed-in people', async () => {
    expect((await short((await link()).body.code, '')).status).toBe(401);
  });
});

describe('the way back from VTC', () => {
  /** After 30 starts from one address the next is refused, and the redirect repeats the kept page. */
  const kept = async (next: string) => {
    await app.close();
    const settings = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: url,
      DATA_DIR: dataDir,
      PUBLIC_ORIGIN: SHARE,
      VTC_SSO_BASE_URL: 'https://sso.example.com',
      VTC_SSO_SERVICE_ID: 'made-up-service',
      VTC_SSO_PRIVATE_KEY: 'made-up',
    });
    app = await buildApp({ config: settings, db });
    const path = `/api/auth/vtc?next=${encodeURIComponent(next)}`;
    for (let count = 0; count < 30; count += 1) await app.inject(path);
    const { headers } = await app.inject(path);
    await app.close();
    await start();
    return new URL(headers.location as string, SHARE).searchParams.get('next');
  };

  it.each([
    ...['/s/k7m2qx', '/s/k7m2qx?from=3', '/editor/1f0c-22?scene=1%402&link=k7m2qx'],
    ...['/psd/1f0c-22?changes=k7m2qx', '/psd/1f0c-22?changes=k7m2qx&from=3'],
  ])('keeps %s', async (next) => {
    expect(await kept(next)).toBe(next);
  });

  it.each([
    '/editor/1f0c?scene=1%402&link=k7m2qx&next=//evil.example.com',
    '/editor/1f0c?scene=//evil.example.com&link=k7m2qx',
    '/editor/1f0c?scene=1%402',
    'https://evil.example.com/editor/1f0c?scene=1%402&link=k7m2qx',
    '//evil.example.com/editor/1f0c?scene=1%402&link=k7m2qx',
    '/s//evil.example.com',
  ])('leaves out %s', async (next) => {
    expect(await kept(next)).toBeNull();
  });
});
