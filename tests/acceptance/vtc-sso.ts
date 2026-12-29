import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encodeSsoUserData } from '../../apps/server/src/modules/vtc-sso/triple-des.js';

export const PRIVATE_KEY = 'test-private-key-not-real';

/**
 * Stands in for the SSO on this computer. Whoever comes is signed in as `person` at once and sent
 * back with a ticket, which is made with another key when `isWrong` is set.
 */
export async function fakeSso() {
  let tickets = 0;
  const sso = {
    person: { userId: '10482', email: 'sso.person@example.com' },
    isWrong: false,
    address: '',
    close: () => new Promise<unknown>((done) => server.close(done)),
  };
  const server = createServer((request, response) => {
    const asked = new URL(request.url!, sso.address).searchParams;
    // The milliseconds tell the tickets apart, so that none counts as used already.
    const second = Math.floor(Date.now() / 1000) - 1;
    const local = new Date(second * 1000 + (tickets += 1) + 7 * 3_600_000);
    const ticket = encodeSsoUserData(
      sso.isWrong ? 'another-key-not-real' : PRIVATE_KEY,
      'test-public-key-not-real',
      {
        ...sso.person,
        requestLoginDateTime: local.toISOString().slice(0, 23).replace('T', ' '),
        requestIp: '10.0.0.1',
      },
    );
    const back = new URL(asked.get('continue')!);
    back.search = String(new URLSearchParams({ r: '1', ud: ticket, url: asked.get('url')! }));
    response.writeHead(302, { location: back.href }).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  sso.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return sso;
}
