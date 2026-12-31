import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export const PLANE_KEY = 'plane_layerly_made-up-key-for-tests';
export const WORKSPACE_ID = '3f2b1c4a-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
export const OTHER_WORKSPACE_ID = '7a1d2e3f-4b5c-4d6e-8f90-1a2b3c4d5e6f';
export const PROJECT_ID = 'a1111111-1111-4111-8111-111111111111';
export const TASK_ID = 'b2222222-2222-4222-8222-222222222222';
export const OTHER_TASK_ID = 'c3333333-3333-4333-8333-333333333333';

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };
/** What Plane sends when too many requests arrive. It has not the form of its other errors. */
export const BUSY: Answer = {
  status: 429,
  body: { error_code: 5900, error_message: 'RATE_LIMIT_EXCEEDED' },
  headers: { 'retry-after': '60' },
};

export type PlanePerson = { id: string; name: string };
export type PlaneTask = {
  id: string;
  key: string;
  name: string;
  state: string;
  isHidden?: 'archived' | 'deleted';
  /** The keys of the tasks that wait for this one. */
  blocks?: string[];
  stateGroup?: string;
  startedAt?: string | null;
  startedBy?: PlanePerson | null;
  assignees?: PlanePerson[];
};
export type PlaneComment = {
  id: string;
  /** The task it is written on. */
  taskId: string;
  author: string;
  mentioned: PlanePerson[];
  url: string;
  name: string;
  fromVersion: number;
  toVersion: number;
  note: string;
  changes: { kind: string; layer: string; detail: string }[];
  more: number;
};
export type PlaneLink = { id: string; url: string; name: string; kind: string; taskId: string };
export type PlaneCall = {
  method: string;
  path: string;
  /** The header with the name of the person. */
  header: string | undefined;
  headers: IncomingMessage['headers'];
  body: string;
};

const KINDS = ['added', 'removed', 'picture', 'text', 'moved', 'look', 'shown', 'hidden', 'other'];
/** Somebody in Plane. Only the name counts here. */
export const planePerson = (name: string): PlanePerson => ({
  id: `d4444444-4444-4444-8444-${Buffer.from(name.padEnd(6)).toString('hex').slice(0, 12)}`,
  name,
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** How both apps compare names. */
const compared = (name: string) => name.normalize('NFC').trim().toLowerCase();
const error = (status: number, code: string): Answer => ({ status, body: { error: code } });

const read = async (request: IncomingMessage) => {
  let text = '';
  for await (const chunk of request) text += chunk;
  return text;
};

/**
 * Stands in for Plane on this computer and follows the contract with it. `answer` replaces what it
 * would say: with something else, or with nothing at all when it is 'silent'. `script` does the
 * same for the next requests, one entry each; 'lose' does the work and then drops the answer.
 */
export async function fakePlane() {
  const plane = {
    address: '',
    answer: undefined as Answer | 'silent' | undefined,
    script: [] as (Answer | 'lose' | 'drop' | undefined)[],
    requests: [] as { method: string; path: string; key: string | undefined }[],
    calls: [] as PlaneCall[],
    /** Runs when a request arrives, before anything is done with it. */
    onCall: undefined as ((call: PlaneCall) => Promise<void> | void) | undefined,
    workspaceId: WORKSPACE_ID,
    /** The names of the members. */
    members: ['admin', 'member'] as string[],
    /** Members who only look in the project. */
    guests: [] as string[],
    project: { id: PROJECT_ID, identifier: 'EX', name: 'Dự án mẫu' },
    tasks: [
      { id: TASK_ID, key: 'EX-42', name: 'Design the shop screen', state: 'In Progress' },
      { id: OTHER_TASK_ID, key: 'EX-43', name: 'Draw the gift box', state: 'Todo' },
    ] as PlaneTask[],
    links: [] as PlaneLink[],
    comments: [] as PlaneComment[],
    /** Whether it is from before it could tell about the work on a task. */
    isOld: false,
    /** Whether it is from before it could find the task of whoever goes on from the linked one. */
    isOnlyAboutLinked: false,
    /** What Plane does when somebody moves a task to a state that counts as started. */
    start(name: string, at = new Date(), key = 'EX-42'): void {
      const task = this.tasks.find((each) => each.key === key)!;
      Object.assign(task, { state: 'In Progress', stateGroup: 'started' });
      Object.assign(task, { startedAt: at.toISOString(), startedBy: planePerson(name) });
    },
    close: () =>
      new Promise<unknown>((done) => {
        server.close(done);
        server.closeAllConnections();
      }),
  };
  const taskOf = (task: PlaneTask) => ({
    id: task.id,
    key: task.key,
    name: task.name,
    state: task.state,
    url: `https://plane.example.com/example/browse/${task.key}/`,
  });

  const statusOf = (task: PlaneTask) => ({
    ...taskOf(task),
    stateGroup: task.stateGroup ?? 'unstarted',
    startedAt: task.startedAt ?? null,
    startedBy: task.startedBy ?? null,
    assignees: task.assignees ?? [],
  });
  const blockedBy = ({ blocks = [] }: PlaneTask) =>
    plane.tasks.filter((task) => blocks.includes(task.key) && !task.isHidden);
  /** The task of whoever does the work: a started one, or a completed one, or one that waits. */
  const workTaskOf = (linked: PlaneTask): PlaneTask => {
    if (plane.isOnlyAboutLinked) return linked;
    const rank = ({ stateGroup = 'unstarted' }: PlaneTask) =>
      ['started', 'completed'].includes(stateGroup) ? (stateGroup === 'started' ? 0 : 1) : 2;
    const [best] = blockedBy(linked)
      .filter((task) => task.stateGroup !== 'cancelled')
      .filter((task) => rank(linked) > 0 || rank(task) === 0)
      .sort((one, other) => rank(one) - rank(other));
    return best ?? linked;
  };
  const isChange = ({ kind, layer, detail }: PlaneComment['changes'][number]) =>
    KINDS.includes(kind) && typeof layer === 'string' && typeof detail === 'string';
  function comment(author: string, linked: PlaneTask, body: string): Answer {
    const given = JSON.parse(body) as Omit<PlaneComment, 'taskId'> & { taskId?: string };
    const wanted = plane.isOnlyAboutLinked ? undefined : given.taskId;
    const task = wanted
      ? [linked, ...blockedBy(linked)].find((each) => each.id === wanted)
      : workTaskOf(linked);
    if (!task) return error(404, 'not_found');
    const { id, url, name, fromVersion, toVersion, note, changes, more } = given;
    if (
      !UUID.test(id) ||
      !/^https?:\/\/[\x21-\x7e]+$/.test(url) ||
      !name ||
      [...name].length > 255 ||
      ![fromVersion, toVersion, more].every(Number.isInteger) ||
      typeof note !== 'string' ||
      note.length > 2000 ||
      changes.length > 50 ||
      !changes.every(isChange)
    )
      return error(400, 'invalid_request');
    const known = plane.comments.find((each) => each.id === id);
    const isOther = (person: PlanePerson | null | undefined) =>
      person && compared(person.name) !== compared(author) ? [person] : [];
    const assigned = (task.assignees ?? []).flatMap(isOther);
    const mentioned = assigned.length > 0 ? assigned : isOther(task.startedBy);
    const { key } = task;
    const made = known ?? { ...given, author, taskId: task.id, mentioned };
    if (!known) plane.comments.push(made);
    const address = `https://plane.example.com/example/browse/${key}/#comment-${id}`;
    return { status: known ? 200 : 201, body: { id, url: address, mentioned: made.mentioned } };
  }

  function answerTo(
    method: string,
    path: string,
    key: string | undefined,
    header: string | undefined,
    body: string,
  ): Answer {
    if (key !== PLANE_KEY) return error(401, 'invalid_key');
    const { pathname, searchParams } = new URL(path, 'http://plane.invalid');
    if (!pathname.startsWith('/api/v1/layerly/')) return error(404, 'not_found');
    const parts = pathname.slice('/api/v1/layerly/'.length).split('/').filter(Boolean);
    if (parts.length === 0)
      return {
        status: 200,
        body: { workspace: { id: plane.workspaceId, name: 'Example Team', slug: 'example' } },
      };
    const ids = parts.filter((_part, at) => at % 2 === 1);
    if (ids.some((id) => !UUID.test(id)))
      return { status: 404, body: { error: 'Page not found.' } };

    let name: string;
    try {
      name = decodeURIComponent(header ?? '');
    } catch {
      return error(400, 'invalid_request');
    }
    if (!compared(name)) return error(400, 'user_required');
    const matches = plane.members.filter((member) => compared(member) === compared(name));
    if (matches.length === 0) return error(403, 'user_unknown');
    if (matches.length > 1) return error(403, 'user_ambiguous');
    const isGuest = plane.guests.includes(matches[0]!);

    const [area, id, what] = parts;
    if (area === 'projects' && !id) return { status: 200, body: { projects: [plane.project] } };
    if (area === 'projects' && what === 'tasks') {
      if (id !== plane.project.id) return error(404, 'not_found');
      // Plane takes the letters as they arrive: it does not bring them into one Unicode form.
      const search = (searchParams.get('search') ?? '').toLowerCase();
      const found = plane.tasks.filter(
        (task) => !task.isHidden && `${task.key} ${task.name}`.toLowerCase().includes(search),
      );
      return { status: 200, body: { tasks: found.map(taskOf) } };
    }
    if (area === 'tasks' && what === 'links' && method === 'POST') {
      const task = plane.tasks.find((each) => each.id === id);
      if (!task || task.isHidden === 'deleted') return error(404, 'not_found');
      const given = JSON.parse(body) as PlaneLink;
      if (
        !/^https?:\/\/[\x21-\x7e]+$/.test(given.url) ||
        given.url.length > 2048 ||
        !given.name ||
        [...given.name].length > 255 ||
        !['scene', 'psd'].includes(given.kind)
      )
        return error(400, 'invalid_request');
      const existing = plane.links.find((link) => link.taskId === id && link.url === given.url);
      if (!existing && task.isHidden) return error(404, 'not_found');
      if (isGuest) return error(403, 'not_allowed');
      const link = existing ?? {
        id: randomUUID(),
        url: given.url,
        name: '',
        kind: '',
        taskId: task.id,
      };
      link.name = given.name;
      link.kind = given.kind;
      if (!existing) plane.links.push(link);
      const shown = { id: link.id, url: link.url, name: link.name, kind: link.kind };
      return { status: existing ? 200 : 201, body: { ...shown, task: taskOf(task) } };
    }
    if (area === 'links' && id) {
      // What a Plane says that only knows how to remove a link.
      if (plane.isOld && what) return error(404, 'Page not found.');
      if (plane.isOld && method !== 'DELETE') return error(405, 'invalid_request');
      const link = plane.links.find((each) => each.id === id);
      const task = plane.tasks.find((each) => each.id === link?.taskId);
      if (!link || !task || task.isHidden === 'deleted') return error(404, 'not_found');
      if (!what && method === 'GET')
        return { status: 200, body: { task: statusOf(workTaskOf(task)) } };
      if (what === 'changes' && method === 'POST')
        return isGuest ? error(403, 'not_allowed') : comment(matches[0]!, task, body);
      if (what || method !== 'DELETE') return error(405, 'invalid_request');
      if (isGuest) return error(403, 'not_allowed');
      plane.links.splice(plane.links.indexOf(link), 1);
      return { status: 204 };
    }
    return error(404, 'not_found');
  }

  const server = createServer(async (request, response) => {
    const key = request.headers['x-api-key'] as string | undefined;
    const header = request.headers['x-plane-user-name'] as string | undefined;
    const method = request.method!;
    plane.requests.push({ method, path: request.url!, key });
    const { headers: received, url } = request;
    const call = { method, path: url!, header, headers: received, body: await read(request) };
    plane.calls.push(call);
    await plane.onCall?.(call);
    if (plane.answer === 'silent') return;
    const step = plane.script.shift();
    if (step === 'drop') return void request.socket.destroy();
    const given = step === 'lose' ? undefined : (step ?? plane.answer);
    const { status, body, headers } = given ?? answerTo(method, call.path, key, header, call.body);
    if (step === 'lose') return void request.socket.destroy();
    const isText = typeof body === 'string';
    const type = isText ? 'text/html' : 'application/json';
    response.writeHead(status, { 'content-type': type, ...headers });
    response.end(body === undefined ? undefined : isText ? body : JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  plane.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return plane;
}
