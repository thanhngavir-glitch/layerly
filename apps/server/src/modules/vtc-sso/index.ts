import type { FastifyInstance } from 'fastify';
import { LoginRateLimiter } from '../auth/rate-limit.js';
import { ReplayGuard } from './replay-guard.js';
import { registerVtcSsoRoutes, type VtcSsoRouteOptions } from './routes.js';
import { SignIns } from './sign-ins.js';

const STARTS_PER_ADDRESS = 30;
const START_WINDOW_MS = 60_000;

/** Adds the sign-in with VTC to the server. Without its settings, its addresses answer 404. */
export function registerVtcSso(app: FastifyInstance, options: VtcSsoRouteOptions): void {
  registerVtcSsoRoutes(app, {
    ...options,
    signIns: new SignIns(),
    replay: new ReplayGuard(),
    starts: new LoginRateLimiter(Infinity, STARTS_PER_ADDRESS, START_WINDOW_MS),
  });
}
