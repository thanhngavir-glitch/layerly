import { describeShape, latestInstant, parseSsoLoginTimeCandidates } from './login-time.js';
import type { ReplayGuard } from './replay-guard.js';
import { decodeSsoUserData, TripleDesError } from './triple-des.js';

/** The SSO sends `m` of the login address back as `r`, so what we send is what we expect. */
export const SUCCESS_STATE = '1';
const MAX_AGE_MS = 300_000;
const SKEW_MS = 60_000;
const MAX_EMAIL_LENGTH = 254;

export type TicketRefusal =
  | 'sso_failed'
  | 'missing_ticket'
  | 'decrypt_failed'
  | 'malformed'
  | 'time_unparsed'
  | 'stale'
  | 'clock_skew'
  | 'replayed';

export type TicketResult =
  | { ok: true; email: string; userId: string; timeShape: string }
  | { ok: false; reason: TicketRefusal; timeShape?: string };

/** One '@' with text on both sides and a dotted domain, without spaces or control characters. */
function isPlausibleEmail(value: string): boolean {
  return (
    value.length <= MAX_EMAIL_LENGTH &&
    // eslint-disable-next-line no-control-regex
    /^[^\s@\x00-\x1f]+@[^\s@\x00-\x1f.]+(\.[^\s@\x00-\x1f.]+)+$/.test(value)
  );
}

/**
 * Checks what the SSO sent back. A refusal carries a reason and at most the shape of the login time,
 * never the ticket, the email or the time, so both can go into a log.
 */
export function checkTicket(
  query: { r?: string; ud?: string },
  privateKey: string,
  replay: ReplayGuard,
  now = Date.now(),
): TicketResult {
  if (query.r !== SUCCESS_STATE) return { ok: false, reason: 'sso_failed' };
  if (!query.ud) return { ok: false, reason: 'missing_ticket' };

  let data;
  try {
    data = decodeSsoUserData(privateKey, query.ud);
  } catch (error) {
    return { ok: false, reason: error instanceof TripleDesError ? error.reason : 'malformed' };
  }

  const timeShape = describeShape(data.requestLoginDateTime);
  const refuse = (reason: TicketRefusal): TicketResult => ({ ok: false, reason, timeShape });
  const candidates = parseSsoLoginTimeCandidates(data.requestLoginDateTime);
  const latest = latestInstant(candidates);
  if (!latest) return refuse('time_unparsed');
  const isFresh = (at: Date) =>
    now - at.getTime() <= MAX_AGE_MS + SKEW_MS && at.getTime() - now <= SKEW_MS;
  // An ambiguous date has several readings. It is from the future only when all of them are.
  if (!candidates.some(isFresh))
    return refuse(candidates.every((at) => at.getTime() - now > SKEW_MS) ? 'clock_skew' : 'stale');

  // Only fresh tickets are remembered, so that others cannot fill the memory. It lasts until no
  // reading of the time is fresh any more.
  const until = latest.getTime() + MAX_AGE_MS + SKEW_MS;
  const identity = { userId: data.userId, loginTime: data.requestLoginDateTime };
  if (!replay.firstUse(identity, until)) return refuse('replayed');

  // The ticket has no MAC, so an address that is clearly broken is refused. This comes after the
  // replay record: copied or cut cipher blocks are reported as a replay first.
  const email = data.email.toLowerCase();
  if (!isPlausibleEmail(email)) return refuse('malformed');
  return { ok: true, email, userId: data.userId, timeShape };
}
