import { createHash, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeWebp } from '@design-studio/effects/samples';
import { makePsd } from '@design-studio/psd-io/samples';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig } from '../config.js';
import { closeDatabase, type SqlClient } from '../db/index.js';
import type { AccountRole } from '../modules/permissions/index.js';
import { emptyTables, openTestDatabase, SERVER_URL } from './test-database.js';

const ROLES = ['admin', 'boss', 'lead', 'dev', 'art'] as const;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PART_SIZE = 32 * 1024 * 1024;
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
let seed = 0;
const makeFile = () => {
  seed += 1;
  const paint = [seed % 256, seed >> 8, 90, 255] as const;
  const layer = { id: 1, name: 'Layer', left: 0, top: 0, right: 10, bottom: 10, paint };
  return Buffer.from(makePsd(40, 20, [layer], { composite: paint }));
};

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Person = { id: string; cookie: string };
type Reply = { status: number; body: any };
type Psd = { id: string; hash: string };

let app: DesignStudioApp;
let sql: SqlClient;
let people: Record<AccountRole, Person>;
/** Owns what the others try to change. */
let owner: Person;
let folder = '';
const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-roles-'));

async function call(who: Person, method: Method, path: string, payload?: unknown): Promise<Reply> {
  const isContent = Buffer.isBuffer(payload);
  const reply = await app.inject({
    ...{ method, url: `/api${path}` },
    headers: {
      cookie: who.cookie,
      ...(isContent ? { 'content-type': 'application/octet-stream' } : {}),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  const isJson = String(reply.headers['content-type']).includes('json');
  return { status: reply.statusCode, body: isJson ? reply.json() : undefined };
}
async function signup(name: string): Promise<Person> {
  const payload = { email: `${name}@example.com`, name, password: 'password-1' };
  const reply = await app.inject({ method: 'POST', url: '/api/auth/signup', payload });
  return { id: reply.json().user.id, cookie: String(reply.headers['set-cookie']).split(';')[0]! };
}
const setRole = (who: Person, role: unknown, by = people.admin) =>
  call(by, 'PATCH', `/admin/users/${who.id}`, { role });
const made = async (answer: Promise<Reply>) => {
  const { status, body } = await answer;
  expect(status, JSON.stringify(body)).toBeLessThan(300);
  return body;
};
const store = async (content = makeFile()) =>
  (await made(call(owner, 'POST', '/blobs', content))).hash as string;
const newPsd = async (): Promise<Psd> =>
  made(call(owner, 'POST', `/projects/${folder}/psds`, { name: `${randomUUID()}.psd`, hash: await store() }));
const newFolder = async () => (await made(call(owner, 'POST', '/projects', { name: 'Other' }))).id as string;
const versionsOf = async ({ id }: Psd) =>
  (await made(call(owner, 'GET', `/psds/${id}/versions`))) as { id: string; number: number }[];
const newFile = async (who = owner) => (await made(call(who, 'POST', '/files', { name: 'Game' }))).id as string;
const PLACE = { pageId: 'page-1', x: 1, y: 2 };

/** The threads of a design file and of a PSD work alike. `lead` starts them and `owner` answers. */
const discussions = {
  'a design file': async () => {
    const path = `/files/${await newFile()}/comments`;
    return { path, start: (who: Person) => call(who, 'POST', path, { ...PLACE, body: 'Hello' }) };
  },
  'a version of a PSD': async () => {
    const psd = await newPsd();
    const [version] = await versionsOf(psd);
    const to = `/psds/${psd.id}/versions/${version!.id}/comments`;
    return {
      path: `/psds/${psd.id}/comments`,
      start: (who: Person) => call(who, 'POST', to, { body: 'Hello' }),
    };
  },
};
const newThread = async (kind: keyof typeof discussions) => {
  const { path, start } = await discussions[kind]();
  const { id } = await made(start(owner));
  const thread = await made(call(owner, 'POST', `${path}/${id}/replies`, { body: 'More' }));
  const at = `${path}/${id}`;
  return { at, comment: `${at}/replies/${thread.comments[0].id}` };
};

const newEffect = async () => {
  const frame = { width: 4, height: 4, color: [1, 2, 3, 255] as const };
  const content = makeWebp({ width: 4, height: 4, frames: [frame, frame] });
  const { hash } = await made(call(owner, 'POST', '/effect-files', content));
  return { kind: 'picture', name: 'Glow', files: [{ role: 'picture', name: 'a.webp', hash }] };
};
/** The address of an effect that lies on a file. */
const addedEffect = async () => {
  const to = `/psds/${(await newPsd()).id}/effects`;
  return `${to}/${(await made(call(owner, 'POST', to, await newEffect()))).id}`;
};

type Ability = {
  allowed: readonly AccountRole[];
  /** The reason that is given to everybody else. */
  reason?: string;
  tries: Record<string, (who: Person) => Promise<Reply>>;
};
const forBothKinds = (attempt: (who: Person, kind: keyof typeof discussions) => Promise<Reply>) =>
  Object.fromEntries(
    (Object.keys(discussions) as (keyof typeof discussions)[]).map((kind) => [
      kind,
      (who: Person) => attempt(who, kind),
    ]),
  );
const lookAt = (path: string) => async (who: Person) => {
  const psd = await newPsd();
  return call(who, 'GET', `/psds/${psd.id}${path}`);
};
/** Every request that changes something in the library, by the address it goes to. */
const libraryWrites: Record<string, (who: Person) => Promise<Reply>> = {
  'POST /api/projects': (who) => call(who, 'POST', '/projects', { name: 'Mine' }),
  'POST /api/projects/:projectId/folders': async (who) =>
    call(who, 'POST', `/projects/${await newFolder()}/folders`, { name: 'Inside' }),
  'POST /api/projects/:projectId/moved': async (who) => {
    const { id } = await newPsd();
    return call(who, 'POST', `/projects/${await newFolder()}/moved`, { ids: [id] });
  },
  'PATCH /api/projects/:projectId': async (who) =>
    call(who, 'PATCH', `/projects/${await newFolder()}`, { name: 'Renamed' }),
  'DELETE /api/projects/:projectId': async (who) => call(who, 'DELETE', `/projects/${await newFolder()}`),
  'POST /api/projects/:projectId/restore': async (who) => {
    const id = await newFolder();
    await made(call(owner, 'DELETE', `/projects/${id}`));
    return call(who, 'POST', `/projects/${id}/restore`);
  },
  'POST /api/projects/:projectId/psds': async (who) =>
    call(who, 'POST', `/projects/${folder}/psds`, { name: `${randomUUID()}.psd`, hash: await store() }),
  'DELETE /api/psds/:psdId': async (who) => call(who, 'DELETE', `/psds/${(await newPsd()).id}`),
  'POST /api/psds/:psdId/restore': async (who) => {
    const { id } = await newPsd();
    await made(call(owner, 'DELETE', `/psds/${id}`));
    return call(who, 'POST', `/psds/${id}/restore`);
  },
  'POST /api/psds/:psdId/retry': async (who) => call(who, 'POST', `/psds/${(await newPsd()).id}/retry`),
  'POST /api/psds/:psdId/versions': async (who) => {
    const { id, hash: base } = await newPsd();
    return call(who, 'POST', `/psds/${id}/versions`, { base, older: [], hash: await store() });
  },
  'POST /api/psds/:psdId/versions/:versionId/restore': async (who) => {
    const psd = await newPsd();
    const change = { base: psd.hash, older: [], hash: await store() };
    const saved = await made(call(owner, 'POST', `/psds/${psd.id}/versions`, change));
    const first = (await versionsOf(psd)).find(({ number }) => number === 1)!;
    return call(who, 'POST', `/psds/${psd.id}/versions/${first.id}/restore`, { base: saved.psd.hash });
  },
  'POST /api/psds/:psdId/editing': async (who) => call(who, 'POST', `/psds/${(await newPsd()).id}/editing`),
  'POST /api/psds/links': async (who) => {
    const { id: psdId, hash } = await newPsd();
    return call(who, 'POST', '/psds/links', { links: [{ id: randomUUID(), psdId, hash }] });
  },
  'POST /api/psds/:psdId/effects': async (who) =>
    call(who, 'POST', `/psds/${(await newPsd()).id}/effects`, await newEffect()),
  'PATCH /api/psds/:psdId/effects/:effectId': async (who) =>
    call(who, 'PATCH', await addedEffect(), { look: { x: 5 } }),
  'DELETE /api/psds/:psdId/effects/:effectId': async (who) =>
    call(who, 'DELETE', await addedEffect()),
  'POST /api/psds/:psdId/effects/:effectId/restore': async (who) => {
    const effect = await addedEffect();
    await made(call(owner, 'DELETE', effect));
    return call(who, 'POST', `${effect}/restore`);
  },
};
/** These change nothing in the library, or only what somebody has or wrote themselves. */
const OPEN_TO_ALL = [
  'DELETE /api/psds/:psdId/editing',
  'DELETE /api/psds/links/:linkId',
  'POST /api/psds/match',
  'POST /api/psds/:psdId/opened',
  'POST /api/psds/notices/read',
  'POST /api/psds/:psdId/pictures/keep',
  'POST /api/psds/:psdId/design',
  // Plane decides who may link a task.
  'POST /api/psds/:psdId/plane-links',
  // Only asks Plane how far the tasks are.
  'POST /api/psds/:psdId/plane-links/refresh',
  'POST /api/psds/comments/notices/read',
  'PATCH /api/psds/:psdId/comments/:threadId',
  'DELETE /api/psds/:psdId/comments/:threadId',
  'POST /api/psds/:psdId/comments/:threadId/replies',
  'PATCH /api/psds/:psdId/comments/:threadId/replies/:commentId',
  'DELETE /api/psds/:psdId/comments/:threadId/replies/:commentId',
];
/** These need something else than the right to change the library. */
const OTHERWISE_GUARDED = [
  'POST /api/psds/:psdId/versions/:versionId/pick',
  'DELETE /api/psds/:psdId/pick',
  'POST /api/psds/:psdId/versions/:versionId/comments',
  'POST /api/psds/reviews/seen',
];

const abilities: Record<string, Ability> = {
  'managing accounts': {
    allowed: ['admin'],
    reason: 'admin_only',
    tries: {
      list: (who) => call(who, 'GET', '/admin/users'),
      'the invite code': (who) => call(who, 'GET', '/admin/invite'),
      'a role': (who) => setRole(owner, 'lead', who),
      'a new password': (who) => call(who, 'POST', `/admin/users/${owner.id}/reset`, {}),
    },
  },
  'working in design files': {
    allowed: ROLES,
    tries: {
      create: (who) => call(who, 'POST', '/files', { name: 'Mine' }),
      rename: async (who) => call(who, 'PATCH', `/files/${await newFile(who)}`, { name: 'Better' }),
      delete: async (who) => call(who, 'DELETE', `/files/${await newFile(who)}`),
      'open one of somebody else': async (who) => call(who, 'GET', `/files/${await newFile()}`),
      'place a picture': (who) => call(who, 'POST', '/blobs', PNG),
    },
  },
  'starting a comment': {
    allowed: ['admin', 'boss', 'lead', 'dev'],
    reason: 'cannot_start_comments',
    tries: forBothKinds(async (who, kind) => (await discussions[kind]()).start(who)),
  },
  'answering a comment': {
    allowed: ROLES,
    tries: forBothKinds(async (who, kind) =>
      call(who, 'POST', `${(await newThread(kind)).at}/replies`, { body: 'Done' }),
    ),
  },
  'resolving a comment and opening it again': {
    allowed: ROLES,
    tries: forBothKinds(async (who, kind) => {
      const { at } = await newThread(kind);
      expect((await call(who, 'PATCH', at, { resolved: true })).body.resolved).toBe(true);
      return call(who, 'PATCH', at, { resolved: false });
    }),
  },
  'deleting a comment of somebody else': {
    allowed: ['admin', 'boss', 'lead'],
    reason: 'not_your_comment',
    tries: forBothKinds(async (who, kind) => call(who, 'DELETE', (await newThread(kind)).comment)),
  },
  'deleting a thread of somebody else': {
    allowed: ['admin', 'boss', 'lead'],
    reason: 'not_your_comment',
    tries: forBothKinds(async (who, kind) => call(who, 'DELETE', (await newThread(kind)).at)),
  },
  'changing the words of somebody else': {
    allowed: ['admin'],
    reason: 'not_your_comment',
    tries: forBothKinds(async (who, kind) =>
      call(who, 'PATCH', (await newThread(kind)).comment, { body: 'Other words' }),
    ),
  },
  'changing the library': {
    allowed: ['admin', 'boss', 'lead', 'art'],
    reason: 'cannot_write_library',
    tries: {
      ...libraryWrites,
      'POST /api/blobs': (who) => call(who, 'POST', '/blobs', makeFile()),
      'POST /api/effect-files': (who) => call(who, 'POST', '/effect-files', makeFile()),
      'an upload in parts': async (who) => {
        const content = makeFile();
        const upload = { size: content.length, sha256: sha256(content) };
        const { id } = await made(call(who, 'POST', '/blobs/uploads', upload));
        const part = await call(who, 'PUT', `/blobs/uploads/${id}/parts/0`, content);
        return part.status === 200 ? call(who, 'POST', `/blobs/uploads/${id}/complete`) : part;
      },
    },
  },
  'saving the design file of a PSD': {
    allowed: ['admin', 'boss', 'lead', 'art'],
    reason: 'cannot_write_library',
    tries: {
      save: async (who) => {
        const { id } = await newPsd();
        const isReady = async () =>
          expect((await call(owner, 'GET', `/psds/${id}`)).body.status).toBe('ready');
        await vi.waitFor(isReady, 20_000);
        const { fileId } = await made(call(who, 'POST', `/psds/${id}/design`));
        return call(who, 'POST', `/files/${fileId}/psd/save`, {});
      },
    },
  },
  'looking at the library': {
    allowed: ROLES,
    tries: {
      folders: (who) => call(who, 'GET', '/projects'),
      files: (who) => call(who, 'GET', `/projects/${folder}/psds`),
      'a file': lookAt(''),
      versions: lookAt('/versions'),
      comments: lookAt('/comments'),
      effects: lookAt('/effects'),
      'remembering a file': async (who) =>
        call(who, 'POST', `/psds/${(await newPsd()).id}/opened`),
      'an export of effects': async (who) =>
        call(who, 'GET', (await addedEffect()).replace(/[^/]+$/, 'export')),
      'a download': lookAt('/original'),
    },
  },
  'picking a version': {
    allowed: ['admin', 'boss', 'lead'],
    reason: 'cannot_pick_versions',
    tries: {
      'what it would do': async (who) => {
        const psd = await newPsd();
        const [version] = await versionsOf(psd);
        return call(who, 'GET', `/psds/${psd.id}/versions/${version!.id}/pick`);
      },
      pick: async (who) => {
        const psd = await newPsd();
        const newestId = (await versionsOf(psd))[0]!.id;
        return call(who, 'POST', `/psds/${psd.id}/versions/${newestId}/pick`, { newestId });
      },
      undo: async (who) => call(who, 'DELETE', `/psds/${(await newPsd()).id}/pick`),
    },
  },
  'looking through what was saved': {
    allowed: ['admin', 'boss', 'lead'],
    reason: 'cannot_review',
    tries: {
      list: (who) => call(who, 'GET', '/psds/reviews'),
      'files that wait for a pick': (who) => call(who, 'GET', '/psds/reviews/waiting'),
      seen: (who) => call(who, 'POST', '/psds/reviews/seen', { until: new Date().toISOString() }),
    },
  },
};

vi.setConfig({ testTimeout: 30_000 });

beforeAll(async () => {
  let url: string;
  let db;
  ({ db, sql, url } = await openTestDatabase('design_studio_roles_test'));
  const config = loadConfig({ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir });
  app = await buildApp({ config, db, logStream: { write: () => undefined } });
  await app.ready();
  const admin = await signup('admin');
  people = { admin } as typeof people;
  for (const role of ROLES.slice(1)) {
    people[role] = await signup(role);
    // New accounts start as artists.
    expect((await call(people[role], 'GET', '/auth/me')).body).toMatchObject({ role: 'art' });
    await made(setRole(people[role], role));
  }
}, 30_000);
afterAll(async () => {
  await app?.close();
  if (sql) await closeDatabase(sql);
  rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await sql`DELETE FROM users WHERE email LIKE 'owner%'`;
  await emptyTables(sql, 'projects');
  // Signing up is limited for each address, so this one is made by hand.
  const [{ id }] = (await sql`
    INSERT INTO users (email, name, role) VALUES ('owner@example.com', 'Owner', 'boss') RETURNING id
  `) as unknown as [{ id: string }];
  const token = randomUUID();
  await sql`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (${sha256(Buffer.from(token))}, ${id}, now() + interval '1 day')`;
  owner = { id, cookie: `design_studio_session=${token}` };
  folder = (await made(call(owner, 'POST', '/projects', { name: 'Events' }))).id;
});

describe('what each role may do', () => {
  for (const [name, { allowed, reason, tries }] of Object.entries(abilities))
    describe(name, () => {
      it.each(ROLES)('%s', async (role) => {
        for (const [what, attempt] of Object.entries(tries)) {
          const { status, body } = await attempt(people[role]);
          if (allowed.includes(role)) expect(status, `${what}: ${JSON.stringify(body)}`).toBeLessThan(300);
          else expect([what, status, body.error]).toEqual([what, 403, reason]);
        }
      });
    });

  it('covers every address of the library that changes something', () => {
    const known = [...Object.keys(libraryWrites), ...OPEN_TO_ALL, ...OTHERWISE_GUARDED];
    const writes = app.routes
      .filter(({ method }) => !['GET', 'HEAD', 'OPTIONS'].includes(method))
      .map(({ method, url }) => `${method} ${url}`)
      .filter((route) => /^\w+ \/api\/(projects|psds)\b/.test(route));
    expect(writes.sort()).toEqual(known.sort());
  });

  it('refuses a change to the library without changing anything', async () => {
    const psd = await newPsd();
    const before = await sql`SELECT * FROM psd_versions`;
    await call(people.dev, 'POST', `/psds/${psd.id}/versions`, {
      ...{ base: psd.hash, older: [], hash: await store() },
    });
    await call(people.dev, 'DELETE', `/psds/${psd.id}`);
    expect(await sql`SELECT * FROM psd_versions`).toEqual(before);
    expect((await call(people.dev, 'GET', `/psds/${psd.id}`)).body).toMatchObject({ role: 'viewer' });
  });

  it('lets everyone draw in every design file', async () => {
    const fileId = await newFile();
    const url = await listen();
    for (const role of ROLES) {
      const socket = new WebSocket(`${url}/sync`, { headers: { cookie: people[role].cookie } });
      const welcome = new Promise<{ role: string }>((resolve) =>
        socket.on('message', (raw) => {
          const message = JSON.parse(String(raw));
          if (message.type === 'welcome') resolve(message);
        }),
      );
      await new Promise((resolve) => socket.once('open', resolve));
      socket.send(JSON.stringify({ type: 'join', fileId, version: '', appVersion: '0.1.0' }));
      expect((await welcome).role).toBe('editor');
      socket.close();
    }
  });
});

const listen = async () => {
  if (!app.server.listening) await app.listen({ host: '127.0.0.1', port: 0 });
  return `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
};

describe('changing a role', () => {
  it('counts at once, without signing in again', async () => {
    const me = async () => (await call(owner, 'GET', '/auth/me')).body;
    expect(await me()).toMatchObject({ role: 'boss', isAdmin: false, capabilities: { review: true } });
    const psd = await newPsd();
    await made(setRole(owner, 'dev'));
    expect(await me()).toMatchObject({
      role: 'dev',
      capabilities: { startComments: true, writeLibrary: false, review: false },
    });
    expect((await call(owner, 'DELETE', `/psds/${psd.id}`)).status).toBe(403);
    await made(setRole(owner, 'admin'));
    expect(await me()).toMatchObject({ role: 'admin', isAdmin: true, capabilities: { manageAccounts: true } });
    await made(setRole(owner, 'art'));
    expect(await me()).toMatchObject({ role: 'art', isAdmin: false });
    expect((await call(owner, 'DELETE', `/psds/${psd.id}`)).status).toBe(200);
  });

  it('refuses roles and accounts that do not exist', async () => {
    for (const role of ['leader', 'toString', '', null, 7])
      expect([role, (await setRole(owner, role)).status]).toEqual([role, 400]);
    for (const id of [randomUUID(), 'nonsense'])
      expect((await setRole({ ...owner, id }, 'lead')).status).toBe(404);
    expect((await call(owner, 'GET', '/auth/me')).body.role).toBe('boss');
  });

  it('never takes the last active admin away', async () => {
    const isAdmin = async (who: Person) => (await call(who, 'GET', '/auth/me')).body.role === 'admin';
    for (const role of ROLES.slice(1)) {
      const { status, body } = await setRole(people.admin, role);
      expect([status, body.error]).toEqual([409, 'admin-last']);
    }
    expect(await isAdmin(people.admin)).toBe(true);
    await made(setRole(owner, 'admin'));
    const both = await Promise.all([
      setRole(people.admin, 'boss'),
      setRole(owner, 'boss', owner),
    ]);
    expect(both.map(({ status }) => status).filter((status) => status === 200)).toHaveLength(1);
    const [left] = (await isAdmin(owner)) ? [owner] : [people.admin];
    expect(await isAdmin(left!)).toBe(true);
    await made(setRole(people.admin, 'admin', left));
  });

  it('is heard where the person works, and ends that they are editing a file', async () => {
    const psd = await newPsd();
    await made(call(owner, 'POST', `/psds/${psd.id}/editing`));
    const fileId = await newFile();
    const heard: string[] = [];
    const socket = new WebSocket(`${await listen()}/sync`, { headers: { cookie: owner.cookie } });
    socket.on('message', (raw) => {
      const { type, event } = JSON.parse(String(raw));
      heard.push(event ?? type);
    });
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(JSON.stringify({ type: 'join', fileId, version: '', appVersion: '0.1.0' }));
    await vi.waitFor(() => expect(heard).toContain('welcome'));
    await made(setRole(owner, 'dev'));
    await vi.waitFor(() => expect(heard).toContain('account'));
    expect(socket.readyState).toBe(WebSocket.OPEN);
    socket.close();
    expect((await call(people.art, 'GET', `/psds/${psd.id}`)).body.editors).toEqual([]);
  });
});

describe('losing the right to save halfway', () => {
  it('stops an upload in parts, also when all of them have arrived', async () => {
    const content = Buffer.concat([makeFile(), Buffer.alloc(PART_SIZE)]);
    const upload = { size: content.length, sha256: sha256(content) };
    const { id } = await made(call(owner, 'POST', '/blobs/uploads', upload));
    const send = (part: number) =>
      call(
        ...([owner, 'PUT', `/blobs/uploads/${id}/parts/${part}`] as const),
        content.subarray(part * PART_SIZE, (part + 1) * PART_SIZE),
      );
    await made(send(0));
    await made(setRole(owner, 'dev'));
    expect(await send(1)).toMatchObject({ status: 403, body: { error: 'cannot_write_library' } });
    await made(setRole(owner, 'art'));
    await made(send(1));
    await made(setRole(owner, 'dev'));
    expect((await call(owner, 'POST', `/blobs/uploads/${id}/complete`)).status).toBe(403);
    expect((await call(people.art, 'GET', `/blobs/${upload.sha256}`)).status).toBe(404);
  });

  it.each(['a new file', 'a version', 'an older version', 'a replaced file'])(
    'refuses %s that was on its way to be saved',
    async (which) => {
      const psd = await newPsd();
      const next = { base: psd.hash, older: [], hash: await store() };
      const saved = await made(call(owner, 'POST', `/psds/${psd.id}/versions`, next));
      const [, first] = await versionsOf(psd);
      const hash = which === 'an older version' ? psd.hash : await store();
      const name = saved.psd.name as string;
      const attempts: Record<string, () => Promise<Reply>> = {
        'a new file': () => call(owner, 'POST', `/projects/${folder}/psds`, { name: 'new.psd', hash }),
        'a version': () =>
          call(owner, 'POST', `/psds/${psd.id}/versions`, { base: saved.psd.hash, older: [], hash }),
        'an older version': () =>
          call(owner, 'POST', `/psds/${psd.id}/versions/${first!.id}/restore`, { base: saved.psd.hash }),
        'a replaced file': () =>
          call(owner, 'POST', `/projects/${folder}/psds`, { name, hash, onConflict: 'replace' }),
      };
      const count = async () =>
        (await sql`SELECT count(*)::int AS versions FROM psd_versions`)[0]!.versions as number;
      const before = await count();
      let answer: Promise<Reply> | undefined;
      await sql.begin(async (tx) => {
        // The request was let in and waits here with everything it needs.
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${hash}, 0))`;
        answer = attempts[which]!();
        await vi.waitFor(async () => {
          const [{ waiting }] = (await sql`
            SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event = 'advisory'`) as any;
          expect(waiting).toBe(1);
        });
        await made(setRole(owner, 'dev'));
      });
      expect(await answer).toMatchObject({ status: 403, body: { error: 'cannot_write_library' } });
      expect(await count()).toBe(before);
    },
  );
});

describe('a database from before there were roles', () => {
  it('makes everyone an artist, keeps the admins, and still works for the release before', async () => {
    const name = 'design_studio_roles_upgrade_test';
    const server = postgres(`${SERVER_URL}/postgres`);
    await server.unsafe(`DROP DATABASE IF EXISTS ${name}`);
    await server.unsafe(`CREATE DATABASE ${name}`);
    await server.end();
    const own = postgres(`${SERVER_URL}/${name}`, { onnotice: () => undefined });
    const folder = new URL('../db/migrations', import.meta.url).pathname;
    const before = mkdtempSync(join(tmpdir(), 'design-studio-migrations-'));
    try {
      cpSync(folder, before, { recursive: true });
      const path = join(before, 'meta/_journal.json');
      const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { tag: string }[] };
      const entries = journal.entries.filter(({ tag }) => tag < '0005');
      writeFileSync(path, JSON.stringify({ ...journal, entries }));
      await migrate(drizzle(own), { migrationsFolder: before });
      await own`INSERT INTO users (email, name, is_admin) VALUES ('a@example.com', 'A', true), ('b@example.com', 'B', false)`;

      await migrate(drizzle(own), { migrationsFolder: folder });
      // How the release before adds somebody. It knows nothing about roles.
      await own`INSERT INTO users (id, email, name, disabled, is_admin, password_hash, created_at)
        VALUES (default, 'c@example.com', 'C', default, false, 'hash', default)`;
      const users = await own`SELECT name, is_admin, role FROM users ORDER BY name`;
      expect([...users]).toEqual([
        { name: 'A', is_admin: true, role: 'art' },
        { name: 'B', is_admin: false, role: 'art' },
        { name: 'C', is_admin: false, role: 'art' },
      ]);
      await expect(own`UPDATE users SET role = 'admin'`).rejects.toThrow(/users_role_known/);
    } finally {
      await own.end();
      rmSync(before, { recursive: true, force: true });
    }
  });
});
