import type { FastifyInstance } from 'fastify';
import type { Database } from '../../db/index.js';
import { PlaneConnection } from './connection.js';
import { registerPlaneRoutes, type PlaneRouteOptions } from './routes.js';

export type PlaneModuleOptions = Omit<PlaneRouteOptions, 'connection'> & {
  db: Database;
  /** Encrypts the key. Without it Plane cannot be connected. */
  secret: string | undefined;
};

/** Adds the connection to Plane to the server. */
export function registerPlane(app: FastifyInstance, { db, secret, ...routes }: PlaneModuleOptions) {
  registerPlaneRoutes(app, { ...routes, connection: new PlaneConnection(db, secret) });
}
