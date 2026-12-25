import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api.js';

afterEach(() => vi.unstubAllGlobals());

const answer = (body: BodyInit, status = 200) =>
  vi.stubGlobal('fetch', async () => new Response(body, { status }));

it('takes an answer that was cut off for a lost connection, not for an empty one', async () => {
  answer('[{"id":1},{"i');
  await expect(api('/api/things')).rejects.toMatchObject({ status: 0, code: 'network' });
  answer('[]');
  await expect(api('/api/things')).resolves.toEqual([]);
});

it('says what the server said, or something general when it said nothing useful', async () => {
  answer('{"error":"changed","message":"Look at it first."}', 409);
  await expect(api('/api/things')).rejects.toMatchObject({
    ...{ status: 409, code: 'changed', message: 'Look at it first.' },
  });
  answer('<html>', 502);
  await expect(api('/api/things')).rejects.toMatchObject({ status: 502, code: 'unknown' });
});
