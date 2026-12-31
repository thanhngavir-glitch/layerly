import { z } from 'zod';

/** The only place that knows how Plane is asked. It gives away only the fields that are named here. */
const TIMEOUT_MS = 10_000;
/** The longest name of a link that Plane takes, counted as Plane counts. */
const MAX_NAME = 255;
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Anything else cannot be sent in a header, and no key of Plane has it. */
const SENDABLE = /^[\x20-\x7e]+$/;

export type PlaneProblem = 'invalid_key' | 'plane_busy' | 'not_plane';

/** Asks which workspace the key opens. */
export async function checkKey(
  address: string,
  key: string,
  timeoutMs = TIMEOUT_MS,
): Promise<{ workspaceId: string } | { problem: PlaneProblem }> {
  if (!SENDABLE.test(key)) return { problem: 'invalid_key' };
  try {
    const response = await fetch(`${address}/api/v1/layerly/`, {
      headers: { 'x-api-key': key },
      // A redirect would carry the key to another server.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 401) return { problem: 'invalid_key' };
      return { problem: response.status === 429 ? 'plane_busy' : 'not_plane' };
    }
    const body = (await response.json()) as { workspace?: { id?: unknown } } | null;
    const id = body?.workspace?.id;
    return typeof id === 'string' && UUID.test(id) ? { workspaceId: id } : { problem: 'not_plane' };
  } catch {
    // Nothing answers, not in time, with a redirect, or with something that is not JSON.
    return { problem: 'not_plane' };
  }
}

/** Plane, its key, and in whose name it is asked. */
export type PlaneUser = { address: string; key: string; userName: string };
/** All but `no_answer` are clear: Plane has done nothing for this call. */
export type CallProblem =
  | 'invalid_key'
  | 'invalid_request'
  | 'user_unknown'
  | 'user_ambiguous'
  | 'not_allowed'
  | 'not_found'
  | 'plane_busy'
  /** This Plane is older than what it is asked for. */
  | 'unsupported'
  | 'no_answer';
type Problem = { problem: CallProblem };

const projectsSchema = z.object({
  projects: z.array(z.object({ id: z.string(), identifier: z.string(), name: z.string() })),
});
const taskSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  state: z.string(),
  url: z.string(),
});
const tasksSchema = z.object({ tasks: z.array(taskSchema) });
const personSchema = z.object({ id: z.string(), name: z.string() });
const statusSchema = taskSchema.extend({
  stateGroup: z.string(),
  startedAt: z.string().datetime({ offset: true }).nullable(),
  startedBy: personSchema.nullable(),
  assignees: z.array(personSchema),
});
/** The task that is worked on, who does it, and since when. */
export type TaskStatus = z.infer<typeof statusSchema>;
const commentSchema = z.object({ url: z.string(), mentioned: z.array(personSchema) });
export type SentComment = z.infer<typeof commentSchema>;
const linkSchema = z.object({ id: z.string().regex(UUID), task: taskSchema });

/** Nothing when no answer arrives that can be read. */
async function ask(
  { address, key, userName }: PlaneUser,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: object,
): Promise<{ status: number; body: unknown } | undefined> {
  try {
    const response = await fetch(`${address}/api/v1/layerly/${path}`, {
      method,
      headers: {
        'x-api-key': key,
        // A header cannot hold every letter of a name.
        'x-plane-user-name': encodeURIComponent(userName),
        ...(body && { 'content-type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    try {
      return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
    } catch {
      // The status says enough about a refusal. A success that cannot be read is no answer.
      return response.ok ? undefined : { status: response.status, body: undefined };
    }
  } catch {
    return undefined;
  }
}

function problemOf(answer: { status: number; body: unknown } | undefined): CallProblem {
  switch (answer?.status) {
    case 400:
      return 'invalid_request';
    case 401:
      return 'invalid_key';
    case 403: {
      const code = (answer.body as { error?: unknown } | null | undefined)?.error;
      return code === 'user_unknown' || code === 'user_ambiguous' ? code : 'not_allowed';
    }
    case 404:
      return 'not_found';
    case 405:
      return 'unsupported';
    case 429:
      return 'plane_busy';
    default:
      return 'no_answer';
  }
}

async function read<T>(user: PlaneUser, path: string, schema: z.ZodType<T>): Promise<T | Problem> {
  const answer = await ask(user, 'GET', path);
  const parsed = answer?.status === 200 ? schema.safeParse(answer.body) : undefined;
  return parsed?.success ? parsed.data : { problem: problemOf(answer) };
}

export const listProjects = (user: PlaneUser) => read(user, 'projects/', projectsSchema);

export const listTasks = (user: PlaneUser, projectId: string, search: string) =>
  read(
    user,
    `projects/${projectId}/tasks/?search=${encodeURIComponent(search.normalize('NFC'))}`,
    tasksSchema,
  );

/** The name as Plane takes it, without cutting a letter in two. */
function linkName(name: string): string {
  let kept = '';
  let length = 0;
  for (const { segment } of new Intl.Segmenter().segment(name.trim())) {
    length += [...segment].length;
    if (length > MAX_NAME) break;
    kept += segment;
  }
  return kept || 'Untitled';
}

/**
 * Sends a link, and once more when the answer gets lost: Plane makes one link of both. After a lost
 * answer, a refusal does not say that Plane has no link.
 */
export async function sendLink(
  user: PlaneUser,
  taskId: string,
  link: { url: string; name: string; kind: 'scene' | 'psd' },
): Promise<
  { linkId: string; task: z.infer<typeof taskSchema> } | (Problem & { isAfterLoss: boolean })
> {
  const send = async () => {
    const body = { ...link, name: linkName(link.name) };
    const answer = await ask(user, 'POST', `tasks/${taskId}/links/`, body);
    if (answer && answer.status !== 200 && answer.status !== 201) return answer;
    const parsed = linkSchema.safeParse(answer?.body);
    return parsed.success ? { status: 200, body: parsed.data } : undefined;
  };
  let answer = await send();
  const isAfterLoss = !answer;
  answer ??= await send();
  if (answer?.status !== 200) return { problem: problemOf(answer), isAfterLoss };
  const { id, task } = answer.body as z.infer<typeof linkSchema>;
  return { linkId: id, task };
}

/** An address that an older Plane does not have gives another 404 than a link that is not there. */
function newerProblemOf(answer: Parameters<typeof problemOf>[0]): CallProblem {
  const code = (answer?.body as { error?: unknown } | null | undefined)?.error;
  return answer?.status === 404 && code !== 'not_found' ? 'unsupported' : problemOf(answer);
}

/**
 * How far the work is that a link is about. An older Plane tells about the linked task, a newer one
 * about the task of whoever goes on from there.
 */
export async function readStatus(user: PlaneUser, linkId: string): Promise<TaskStatus | Problem> {
  const answer = await ask(user, 'GET', `links/${encodeURIComponent(linkId)}/`);
  const parsed =
    answer?.status === 200 ? z.object({ task: statusSchema }).safeParse(answer.body) : undefined;
  return parsed?.success ? parsed.data.task : { problem: newerProblemOf(answer) };
}

export type SentChanges = {
  /** Plane writes one comment for it, however often it arrives. */
  id: string;
  /** Where the comment goes. Without it, Plane decides. */
  taskId: string | undefined;
  url: string;
  name: string;
  fromVersion: number;
  toVersion: number;
  note: string;
  changes: { kind: string; layer: string; detail: string }[];
  more: number;
};

/**
 * Sends what changed as a comment, and once more when the answer gets lost, like `sendLink`.
 * `isNew` is false when Plane had this comment already.
 */
export async function sendChanges(
  user: PlaneUser,
  linkId: string,
  changes: SentChanges,
): Promise<(SentComment & { isNew: boolean }) | (Problem & { isAfterLoss: boolean })> {
  const send = async () => {
    const body = { ...changes, name: linkName(changes.name) };
    const answer = await ask(user, 'POST', `links/${encodeURIComponent(linkId)}/changes/`, body);
    if (answer && answer.status !== 200 && answer.status !== 201)
      return { problem: newerProblemOf(answer) };
    const parsed = commentSchema.safeParse(answer?.body);
    return parsed.success ? { ...parsed.data, isNew: answer!.status === 201 } : undefined;
  };
  const first = await send();
  const answer = first ?? (await send()) ?? { problem: 'no_answer' as const };
  return 'problem' in answer ? { ...answer, isAfterLoss: !first } : answer;
}

/** Nothing when the link is gone, whether this call removed it or it was gone before. */
export async function removeLink(user: PlaneUser, linkId: string): Promise<Problem | undefined> {
  const answer = await ask(user, 'DELETE', `links/${encodeURIComponent(linkId)}/`);
  if (answer?.status === 204 || answer?.status === 404) return undefined;
  return { problem: problemOf(answer) };
}
