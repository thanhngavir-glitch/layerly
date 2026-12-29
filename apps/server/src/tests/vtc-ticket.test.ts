import { describe, expect, it } from 'vitest';
import { describeShape, parseSsoLoginTimeCandidates } from '../modules/vtc-sso/login-time.js';
import { ReplayGuard } from '../modules/vtc-sso/replay-guard.js';
import { checkTicket } from '../modules/vtc-sso/ticket.js';
import {
  decodeSsoUserData,
  deriveTripleDesKey,
  encodeSsoUserData,
  TripleDesError,
  tripleDesDecrypt,
  tripleDesEncrypt,
} from '../modules/vtc-sso/triple-des.js';

const PRIVATE_KEY = 'test-private-key-not-real';
const PUBLIC_KEY = 'test-public-key-not-real';
const NOW = Date.parse('2026-11-20T02:15:00Z');

/** The time the SSO writes for a ticket of this age: local time in Vietnam, without a zone. */
const issued = (ageSeconds: number) =>
  new Date(NOW - ageSeconds * 1000 + 7 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');

const person = {
  email: 'a.b@example.com',
  userId: '10482',
  requestLoginDateTime: issued(5),
  requestIp: '10.0.0.1',
};
const ticket = (change: Partial<typeof person> = {}, privateKey = PRIVATE_KEY) =>
  encodeSsoUserData(privateKey, PUBLIC_KEY, { ...person, ...change });

function setup() {
  const clock = { now: NOW };
  const replay = new ReplayGuard({ now: () => clock.now });
  const check = (ud?: string, r: string | undefined = '1') =>
    checkTicket({ r, ud }, PRIVATE_KEY, replay, clock.now);
  return { clock, check };
}
const refusal = (reason: string) => expect.objectContaining({ ok: false, reason });

describe('the cipher of a ticket', () => {
  it('derives the key from the lowercase hex MD5', () => {
    expect(deriveTripleDesKey('abc')).toEqual(Buffer.from('900150983cd24fb0d6963f7d', 'ascii'));
  });

  it('matches values made by .NET', () => {
    // The second one has non-ASCII characters in key and text, which .NET ASCII encoding turns into '?'.
    expect(tripleDesEncrypt(PRIVATE_KEY, 'hello|world')).toBe('SA7lFiPacJ7G7lNUcF9GFg==');
    expect(tripleDesEncrypt('tést-kéy', '  hé|llo  ')).toBe('bvUW888WfZo=');
    expect(tripleDesDecrypt('tést-kéy', 'bvUW888WfZo=')).toBe('h?|llo');
  });

  it('accepts only the canonical base64 spelling', () => {
    const canonical = tripleDesEncrypt(PRIVATE_KEY, 'x'.repeat(8));
    expect(canonical.endsWith('==')).toBe(true);
    // The last character before the padding has unused bits, so several texts give the same bytes.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const last = canonical.length - 3;
    const variant =
      canonical.slice(0, last) + alphabet[alphabet.indexOf(canonical[last]!) ^ 1] + '==';
    expect(Buffer.from(variant, 'base64')).toEqual(Buffer.from(canonical, 'base64'));
    for (const text of [variant, canonical.replace(/=+$/, ''), '', 'AAAA='])
      expect(() => tripleDesDecrypt(PRIVATE_KEY, text), text).toThrow(TripleDesError);
  });

  it('refuses a ticket that lacks a part', () => {
    const inner = (parts: string[]) => tripleDesEncrypt(PUBLIC_KEY + PRIVATE_KEY, parts.join('|'));
    const outer = (parts: string[]) =>
      tripleDesEncrypt(PRIVATE_KEY, `${inner(parts)}|${PUBLIC_KEY}`);
    for (const parts of [
      ['a@example.com', '1', '2026-11-20 09:15:00'],
      ['a@example.com', 'abc', '2026-11-20 09:15:00', '10.0.0.1'],
      ['a@example.com', '9223372036854775808', '2026-11-20 09:15:00', '10.0.0.1'],
      ['', '1', '2026-11-20 09:15:00', '10.0.0.1'],
    ])
      expect(() => decodeSsoUserData(PRIVATE_KEY, outer(parts))).toThrow('malformed');
    expect(() =>
      decodeSsoUserData(PRIVATE_KEY, tripleDesEncrypt(PRIVATE_KEY, 'no-separator')),
    ).toThrow('malformed');
  });
});

describe('the login time', () => {
  const iso = (raw: string) => parseSsoLoginTimeCandidates(raw).map((date) => date.toISOString());

  it('is read in the forms that the SSO may write, as UTC+7 without a zone', () => {
    for (const raw of [
      '2026-11-20T02:15:00Z',
      '2026-11-20T09:15:00+07:00',
      '2026-11-20 09:15:00',
      '11/20/2026 9:15:00 AM',
      '20/11/2026 09:15:00',
      String(NOW / 1000),
      String(NOW),
    ])
      expect(iso(raw), raw).toEqual(['2026-11-20T02:15:00.000Z']);
    expect(iso('05/06/2026 09:15:00')).toHaveLength(2);
  });

  it('gives nothing for a value that is impossible or unknown', () => {
    for (const raw of ['2026-02-30 00:00:00', '2026-11-20 24:00:00', 'garbage', ' '])
      expect(iso(raw), raw).toEqual([]);
  });

  it('can be described without its value', () => {
    expect(describeShape('11/20/2026 9:15 AM')).toBe('dd/dd/dddd d:dd aa');
  });
});

describe('checking a ticket', () => {
  it('reads a fresh ticket, with the email in small letters', () => {
    const { check } = setup();
    expect(check(ticket({ email: 'A.B@Example.COM' }))).toEqual({
      ok: true,
      email: 'a.b@example.com',
      userId: '10482',
      timeShape: 'dddd-dd-dd dd:dd:dd',
    });
  });

  it('keeps all digits of a user ID above 2^53', () => {
    const { check } = setup();
    expect(check(ticket({ userId: '9007199254740993' }))).toMatchObject({
      userId: '9007199254740993',
    });
  });

  it('accepts a plus sign that arrived as a space', () => {
    const { check } = setup();
    let ud = '';
    for (let id = 1; !ud.includes('+'); id += 1) ud = ticket({ userId: String(id) });
    expect(check(ud.replace(/\+/g, ' '))).toMatchObject({ ok: true });
  });

  it('needs a good result and a ticket', () => {
    const { check } = setup();
    expect(check(ticket(), '0')).toEqual(refusal('sso_failed'));
    expect(check(ticket(), '')).toEqual(refusal('sso_failed'));
    expect(check(undefined)).toEqual(refusal('missing_ticket'));
    expect(check('')).toEqual(refusal('missing_ticket'));
  });

  it('refuses a ticket that is changed, cut, not base64 or made with another key', () => {
    const { check } = setup();
    const body = Buffer.from(ticket(), 'base64');
    body[body.length - 1]! ^= 1;
    for (const ud of [
      body.toString('base64'),
      ticket().slice(0, -8),
      'not base64 !!',
      ticket({}, 'another-private-key-not-real'),
    ])
      expect(check(ud), ud).toEqual(refusal('decrypt_failed'));
  });

  it('refuses a ticket that is too old, from the future or with a time it cannot read', () => {
    const { check } = setup();
    expect(check(ticket({ requestLoginDateTime: issued(361) }))).toEqual(refusal('stale'));
    expect(check(ticket({ requestLoginDateTime: issued(-61) }))).toEqual(refusal('clock_skew'));
    expect(check(ticket({ requestLoginDateTime: 'yesterday at noon' }))).toEqual({
      ok: false,
      reason: 'time_unparsed',
      timeShape: 'aaaaaaaaa aa aaaa',
    });
  });

  it('accepts a ticket up to 300 seconds old, with 60 seconds for clocks that differ', () => {
    const { check } = setup();
    expect(check(ticket({ requestLoginDateTime: issued(360) }))).toMatchObject({ ok: true });
    expect(check(ticket({ requestLoginDateTime: issued(-60) }))).toMatchObject({ ok: true });
  });

  it('refuses a ticket that was used, also when it is rebuilt from its cipher blocks', () => {
    const { check } = setup();
    const ud = ticket();
    expect(check(ud)).toMatchObject({ ok: true });
    expect(check(ud)).toEqual(refusal('replayed'));
    // The same person and time under another ciphertext.
    expect(check(ticket({ requestIp: '10.0.0.2' }))).toEqual(refusal('replayed'));
    expect(check(ticket({ userId: '10483' }))).toMatchObject({ ok: true });
  });

  it('remembers a used ticket until no reading of its time is fresh', () => {
    const { clock, check } = setup();
    // Reads as 11 October or as 10 November.
    const ud = ticket({ requestLoginDateTime: '10/11/2026 09:15:00' });
    clock.now = Date.parse('2026-10-11T02:15:00Z');
    expect(check(ud)).toMatchObject({ ok: true });
    clock.now = Date.parse('2026-11-10T02:15:00Z');
    expect(check(ud)).toEqual(refusal('replayed'));
  });

  it('does not count a refused ticket as used', () => {
    const { clock, check } = setup();
    const ud = ticket({ requestLoginDateTime: issued(400) });
    expect(check(ud)).toEqual(refusal('stale'));
    clock.now = NOW - 390_000;
    expect(check(ud)).toMatchObject({ ok: true });
  });

  it('refuses an email that is not one, and says nothing about what was in the ticket', () => {
    const { check } = setup();
    for (const [index, email] of [
      'no-at-sign',
      'a@',
      'a b@example.com',
      'a@@example.com',
      'a@example',
      `${'x'.repeat(250)}@example.com`,
    ].entries())
      expect(check(ticket({ email, userId: String(index + 1) })), email).toEqual({
        ok: false,
        reason: 'malformed',
        timeShape: 'dddd-dd-dd dd:dd:dd',
      });
  });
});
