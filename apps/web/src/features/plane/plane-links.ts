import { Signal } from '@design-studio/editor-engine';
import { api, ApiError, send } from '../../app/api.js';

export type PlaneLink = {
  code: string;
  /** The frame, or nothing for a PSD. */
  nodeId: string | null;
  isConfirmed: boolean;
  key: string;
  name: string;
  url: string | null;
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

/** The links of one open file or PSD. Its section and its labels show the same. */
export class PlaneLinks {
  readonly state = new Signal<State>({ isConnected: false, links: [] });
  private readonly path: string;
  private round = 0;

  constructor(target: { fileId: string } | { psdId: string }) {
    const [kind, id] = 'psdId' in target ? ['psds', target.psdId] : ['files', target.fileId];
    this.path = `/api/${kind}/${encodeURIComponent(id)}/plane-links`;
    void this.load();
  }

  private async load(): Promise<void> {
    const mine = (this.round += 1);
    const state = await api<State>(this.path).catch(() => undefined);
    // An answer to an earlier question may be about the time before the last change.
    if (state && mine === this.round) this.state.publish(state);
  }

  link(body: {
    taskId: string;
    taskKey: string;
    taskName: string;
    nodeId?: string;
    name?: string;
  }) {
    return this.change(send<PlaneLink>('POST', this.path, body));
  }

  remove(code: string) {
    return this.change(send('DELETE', `/api/plane-links/${encodeURIComponent(code)}`));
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
