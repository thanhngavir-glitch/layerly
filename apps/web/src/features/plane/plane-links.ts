import { Signal } from '@design-studio/editor-engine';
import type { PsdChange } from '@design-studio/psd-io';
import { api, ApiError, send } from '../../app/api.js';

/** What somebody does with a PSD for a task. */
export type Work = {
  /** The task it is done for, which may be another one than the linked one. */
  task: { key: string; name: string; url: string | null };
  state: string;
  taken: { by: string[]; version: number; at: string } | null;
  /** Only when it is later than the start. */
  replaced: { by: string | null; version: number; at: string } | null;
  /** Whoever hears of a change when this person sends it. */
  tells: string[];
  /** The last change that was sent. */
  sent: { version: number; at: string; url: string | null } | null;
};
export type PlaneLink = {
  code: string;
  /** The frame, or nothing for a PSD. */
  nodeId: string | null;
  isConfirmed: boolean;
  key: string;
  name: string;
  url: string | null;
  /** Only for a PSD, and only when Plane has told about the task. */
  work?: Work | null;
};
/** How the version of a PSD that somebody has for a task differs from the newest one. */
export type Comparison = {
  fromVersion: number;
  toVersion: number;
  /** Missing when the pictures of the older one are not stored any more. */
  fromHash: string | null;
  toHash: string;
  /** False when the layers of one of them cannot be read any more. */
  isKnown: boolean;
  changes: PsdChange[];
  /** How many are left out. */
  more: number;
  /** The layers whose pictures the older one does not have. */
  pictures: number[];
  /** The positions of the changes that were sent. Nothing when it was all of them, or none yet. */
  chosen: number[] | null;
};
export type PlaneTask = { id: string; key: string; name: string; state: string };
export type PlaneProject = { id: string; identifier: string; name: string };
type State = { isConnected: boolean; links: PlaneLink[] };

export const planeTasks = {
  projects: () => api<{ projects: PlaneProject[] }>('/api/plane/projects'),
  tasks: (projectId: string, search: string) =>
    api<{ tasks: PlaneTask[] }>(
      `/api/plane/projects/${encodeURIComponent(projectId)}/tasks?search=${encodeURIComponent(search)}`,
    ),
};

/** The version that whoever does the task has. */
export const versionInUse = ({ work }: PlaneLink): number | undefined =>
  (work?.replaced ?? work?.taken)?.version;

/**
 * Whether this person can tell somebody that there is a newer version than the one in use, and
 * nobody has done so yet.
 */
export function hasNews(link: PlaneLink, version: number): boolean {
  const used = versionInUse(link);
  if (used === undefined || used >= version) return false;
  const { sent, tells } = link.work!;
  return tells.length > 0 && (sent?.version ?? 0) < version;
}

/** A PSD with everything marked that is new for a task. */
export const changesPath = (psdId: string, code: string, from?: number) =>
  `/psd/${psdId}?changes=${encodeURIComponent(code)}${from ? `&from=${from}` : ''}`;

export const loadChanges = (code: string, from?: number) =>
  api<Comparison>(
    `/api/plane-links/${encodeURIComponent(code)}/changes${from ? `?from=${from}` : ''}`,
  );

/** The links of one open file or PSD. Its section and its labels show the same. */
export class PlaneLinks {
  readonly state = new Signal<State>({ isConnected: false, links: [] });
  private readonly path: string;
  private readonly isPsd: boolean;
  private readonly first: Promise<void>;
  private round = 0;

  constructor(target: { fileId: string } | { psdId: string }) {
    const [kind, id] = 'psdId' in target ? ['psds', target.psdId] : ['files', target.fileId];
    this.path = `/api/${kind}/${encodeURIComponent(id)}/plane-links`;
    this.isPsd = 'psdId' in target;
    this.first = this.load();
  }

  async load(): Promise<void> {
    const mine = (this.round += 1);
    const state = await api<State>(this.path).catch(() => undefined);
    // An answer to an earlier question may be about the time before the last change.
    if (state && mine === this.round) this.state.publish(state);
  }

  /** Asks Plane how far the tasks are. When it does not answer, what is known stays. */
  async refresh(): Promise<void> {
    await this.first;
    if (!this.isPsd || this.state.value.links.length === 0) return;
    await send('POST', `${this.path}/refresh`).catch(() => undefined);
    await this.load();
  }

  async link(body: {
    taskId: string;
    taskKey: string;
    taskName: string;
    nodeId?: string;
    name?: string;
  }) {
    const link = await this.change(send<PlaneLink>('POST', this.path, body));
    void this.refresh();
    return link;
  }

  remove(code: string) {
    return this.change(send('DELETE', `/api/plane-links/${encodeURIComponent(code)}`));
  }

  /** Tells whoever does the task which of the changes between these versions matter. */
  tell(
    code: string,
    body: { fromVersion: number; toVersion: number; note: string; chosen: number[] },
  ) {
    return this.change(
      send<{ told: string[] }>(
        'POST',
        `/api/plane-links/${encodeURIComponent(code)}/changes`,
        body,
      ),
    );
  }

  /** Says that this version is in place now. */
  replace(code: string, version: number) {
    const path = `/api/plane-links/${encodeURIComponent(code)}/replaced`;
    return this.change(send('POST', path, { version }));
  }

  /** Reads the links again, also after a failure: the server may have kept a row. */
  private async change<T>(request: Promise<T>): Promise<T> {
    try {
      const answer = await request;
      await this.load();
      return answer;
    } catch (error) {
      // With Plane off the section would go, and the message with it.
      if (!(error instanceof ApiError && error.code === 'plane_off')) await this.load();
      throw error;
    }
  }
}
