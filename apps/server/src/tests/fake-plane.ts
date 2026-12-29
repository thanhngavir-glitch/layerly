import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export const PLANE_KEY = 'plane_layerly_made-up-key-for-tests';
export const WORKSPACE_ID = '3f2b1c4a-9d8e-4f7a-8b6c-5d4e3f2a1b0c';

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };
/** What Plane sends when too many requests arrive. It has not the form of its other errors. */
export const BUSY: Answer = {
  status: 429,
  body: { error_code: 5900, error_message: 'RATE_LIMIT_EXCEEDED' },
  headers: { 'retry-after': '60' },
};

/**
 * Stands in for Plane on this computer and follows the contract with it. `answer` replaces what it
 * would say: with something else, or with nothing at all when it is 'silent'.
 */
export async function fakePlane() {
  const plane = {
    address: '',
    answer: undefined as Answer | 'silent' | undefined,
    requests: [] as { method: string; path: string; key: string | undefined }[],
    close: () =>
      new Promise<unknown>((done) => {
        server.close(done);
        server.closeAllConnections();
      }),
  };
  const server = createServer((request, response) => {
    const key = request.headers['x-api-key'] as string | undefined;
    plane.requests.push({ method: request.method!, path: request.url!, key });
    if (plane.answer === 'silent') return;
    const check: Answer =
      request.url !== '/api/v1/layerly/'
        ? { status: 404, body: { error: 'not_found' } }
        : key !== PLANE_KEY
          ? { status: 401, body: { error: 'invalid_key' } }
          : {
              status: 200,
              body: { workspace: { id: WORKSPACE_ID, name: 'Example Team', slug: 'example' } },
            };
    const { status, body, headers } = plane.answer ?? check;
    const isText = typeof body === 'string';
    const type = isText ? 'text/html' : 'application/json';
    response.writeHead(status, { 'content-type': type, ...headers });
    response.end(isText ? body : JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  plane.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return plane;
}
