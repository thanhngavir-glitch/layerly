import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../../db/index.js';
import type { FileRecord } from '../../db/schema.js';
import type { FileService } from '../files/service.js';
import type { PsdLibrary } from '../psd-library/index.js';
import { PlaneConnection } from './connection.js';
import { LinkNames } from './link-names.js';
import { registerPlaneLinkRoutes } from './link-routes.js';
import { PlaneLinks } from './links.js';
import { registerPlaneRoutes, type PlaneRouteOptions } from './routes.js';

export type PlaneModuleOptions = Omit<PlaneRouteOptions, 'connection'> & {
  db: Database;
  /** Encrypts the key. Without it Plane cannot be connected. */
  secret: string | undefined;
  library: PsdLibrary;
  files: FileService;
  /** What a frame of a file is called now. Nothing when it is gone. */
  frameName(fileId: string, nodeId: string): Promise<string | undefined>;
  /** Answers the request itself and returns nothing when there is no such file for this person. */
  requireFile(request: FastifyRequest, reply: FastifyReply): Promise<FileRecord | undefined>;
  /** Where people open the app. Without it, the address of the request is used. */
  shareOrigin: string | undefined;
};

/** Adds the connection to Plane and the links to its tasks to the server. */
export function registerPlane(app: FastifyInstance, options: PlaneModuleOptions) {
  const { db, secret, requireUser, requireFile, library, shareOrigin, files, frameName } = options;
  const connection = new PlaneConnection(db, secret);
  const links = new PlaneLinks(db, connection, shareOrigin);
  const names = new LinkNames({ links, connection, files, frameName });
  registerPlaneRoutes(app, { connection, requireUser });
  registerPlaneLinkRoutes(app, {
    ...{ connection, links, names, files, requireUser, requireFile, library },
  });
  return {
    beforeFileRemoved: (fileId: string) => links.beforeFileRemoved(fileId),
    renewNames: (...change: Parameters<LinkNames['renew']>) => names.renew(...change),
  };
}
