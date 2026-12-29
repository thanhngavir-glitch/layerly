import { api, send } from '../../app/api.js';

/** What the server tells an admin. The key never comes back. */
export type PlaneStatus =
  | { state: 'unavailable' }
  | { state: 'off' }
  | { state: 'on'; address: string };

const PATH = '/api/plugins/plane';

export const planeApi = {
  status: () => api<PlaneStatus>(PATH),
  connect: (address: string, key: string) =>
    api<PlaneStatus>(PATH, { method: 'PUT', body: JSON.stringify({ address, key }) }),
  disconnect: () => send<PlaneStatus>('DELETE', PATH),
};
