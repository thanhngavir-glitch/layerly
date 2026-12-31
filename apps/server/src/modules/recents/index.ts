import type { FastifyInstance } from 'fastify';
import type { Database } from '../../db/index.js';
import { registerRecentsRoutes, type RecentsRouteOptions } from './routes.js';
import { Recents } from './service.js';

/** Remembers on the server what each person has opened. */
export function registerRecents(
  app: FastifyInstance,
  { db, ...options }: RecentsRouteOptions & { db: Database },
): void {
  registerRecentsRoutes(app, new Recents(db, options.library, options.roleFor), options);
}
