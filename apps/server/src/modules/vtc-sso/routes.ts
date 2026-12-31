import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ServerConfig } from '../../config.js';
import type { AuthFailure, AuthService } from '../auth/service.js';
import type { LoginRateLimiter } from '../auth/rate-limit.js';
import type { ReplayGuard } from './replay-guard.js';
import type { SignIns } from './sign-ins.js';
import { checkTicket, SUCCESS_STATE } from './ticket.js';

const START = '/api/auth/vtc';
const CONTINUE = `${START}/continue`;
const COOKIE = 'design_studio_vtc';
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: 'lax', path: START } as const;
/** The pages that a sign-in may go on to. Anything else could lead to another site. */
const NEXT =
  /^\/(s\/[\w-]+(\?from=\d+)?|editor\/[\w-]+(\?(thread=[\w-]+|scene=[\w%-]+&link=[\w-]+))?|psd\/folder\/[\w-]+|psd\/[\w-]+(\?(thread=[\w-]+|comments|changes=[\w-]+(&from=\d+)?))?|psd\/[\w-]+\/versions(\/[\w-]+)?(\?thread=[\w-]+)?)$/;

export type VtcSsoRouteOptions = {
  settings: ServerConfig['vtcSso'];
  /** Where people open the app. The SSO sends them back there. */
  address: string | undefined;
  auth: AuthService;
  startSession: (reply: FastifyReply, token: string) => void;
  /** Ends the open connections of somebody. */
  closeUser: (userId: string) => void;
};

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

function refuse(reply: FastifyReply, problem: AuthFailure | 'vtc-failed', next?: string) {
  return reply.redirect(`/login?${new URLSearchParams({ problem, ...(next && { next }) })}`);
}

/** The nonce in the `url` that the SSO sends back, if that is the address we gave it. */
function nonceOf(url: string | undefined, address: string): string | undefined {
  if (!url || !URL.canParse(url)) return undefined;
  const { origin, pathname, searchParams } = new URL(url);
  if (origin !== address || pathname !== CONTINUE) return undefined;
  return searchParams.get('n') ?? undefined;
}

export function registerVtcSsoRoutes(
  app: FastifyInstance,
  {
    settings,
    address,
    auth,
    startSession,
    closeUser,
    signIns,
    replay,
    starts,
  }: VtcSsoRouteOptions & { signIns: SignIns; replay: ReplayGuard; starts: LoginRateLimiter },
): void {
  app.get(START, async (request, reply) => {
    if (!settings || !address) return reply.code(404).send({ error: 'not_found' });
    const asked = text((request.query as { next?: unknown }).next);
    const next = asked && NEXT.test(asked) ? asked : undefined;
    // Every start counts, whatever becomes of it.
    if (!starts.tryStart('', request.ip)) return refuse(reply, 'rate-limited', next);
    starts.recordFailure('', request.ip);
    const nonce = signIns.start(next);
    if (!nonce) return refuse(reply, 'rate-limited', next);
    reply.setCookie(COOKIE, nonce, { ...COOKIE_OPTIONS, maxAge: 600 });
    const back = `${address}${CONTINUE}`;
    const query = [
      ['id', settings.serviceId],
      ['url', `${back}?n=${nonce}`],
      ['continue', back],
      ['m', SUCCESS_STATE],
    ].map(([name, value]) => `${name}=${encodeURIComponent(value!)}`);
    return reply.redirect(`${settings.baseUrl}/Login/?${query.join('&')}`);
  });

  app.get(CONTINUE, async (request, reply) => {
    if (!settings || !address) return reply.code(404).send({ error: 'not_found' });
    // The address of this request holds the ticket.
    reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer');
    const query = request.query as { r?: unknown; ud?: unknown; url?: unknown };

    // The nonce comes first: a request that somebody else made up must not use up a ticket.
    const cookie = request.cookies[COOKIE];
    const url = text(query.url);
    const nonce = nonceOf(url, address);
    const signIn = nonce && nonce === cookie ? signIns.take(nonce) : undefined;
    if (!signIn) {
      // Which part did not arrive is what somebody needs who sets up the SSO.
      let reason = 'unknown_nonce';
      if (!cookie) reason = 'no_cookie';
      else if (!url) reason = 'no_url';
      else if (!nonce) reason = 'other_url';
      else if (nonce !== cookie) reason = 'other_nonce';
      request.log.warn({ event: 'vtc_sign_in_refused', reason });
      return refuse(reply, 'vtc-failed');
    }
    reply.clearCookie(COOKIE, COOKIE_OPTIONS);

    const ticket = checkTicket(
      { r: text(query.r), ud: text(query.ud) },
      settings.privateKey,
      replay,
    );
    if (!ticket.ok) {
      const { reason, timeShape } = ticket;
      request.log.warn({ event: 'vtc_sign_in_refused', reason, timeShape });
      return refuse(reply, 'vtc-failed', signIn.next);
    }
    request.log.info({ event: 'vtc_ticket_accepted', timeShape: ticket.timeShape });

    try {
      const result = await auth.signInWithVtc({ vtcUserId: ticket.userId, email: ticket.email });
      if ('error' in result) {
        request.log.warn({ event: 'vtc_sign_in_refused', reason: result.error });
        return refuse(reply, result.error, signIn.next);
      }
      if (result.joined) closeUser(result.user.id);
      startSession(reply, result.token);
      return reply.redirect(signIn.next ?? '/files');
    } catch (error) {
      // The message of a failed query repeats its values, and the email is one of them.
      const { code } = (error as { cause?: { code?: string } }).cause ?? {};
      request.log.error({ event: 'vtc_sign_in_failed', code });
      return refuse(reply, 'vtc-failed', signIn.next);
    }
  });
}
