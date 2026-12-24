import type { FastifyInstance } from 'fastify';

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

/** WebAssembly needs its own permission; inline styles come from React and the canvas engine. */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const HEADERS = {
  'content-security-policy': CONTENT_SECURITY_POLICY,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

/**
 * Whether a page at `origin` may change data here. Without configured addresses, only the address
 * the request was sent to counts.
 */
export function isAllowedOrigin(
  origin: string,
  allowed: readonly string[],
  host: string | undefined,
): boolean {
  if (allowed.length > 0) return allowed.includes(origin);
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function registerSecurity(app: FastifyInstance, allowedOrigins: readonly string[]): void {
  app.addHook('onRequest', async (request, reply) => {
    const { origin, host } = request.headers;
    // Browsers always send the origin with requests that change something. Its absence means the
    // request does not come from a page, so there is no session that a page could misuse.
    if (READ_ONLY.has(request.method) || origin === undefined) return;
    if (!isAllowedOrigin(origin, allowedOrigins, host))
      return reply
        .code(403)
        .send({ error: 'origin_not_allowed', message: 'This address is not allowed to do that.' });
  });
  app.addHook('onSend', async (_request, reply) => {
    for (const [name, value] of Object.entries(HEADERS))
      if (!reply.hasHeader(name)) reply.header(name, value);
  });
}
