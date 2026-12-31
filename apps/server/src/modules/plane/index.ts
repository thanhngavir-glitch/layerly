import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../../db/index.js';
import type { FileRecord } from '../../db/schema.js';
import type { FileService } from '../files/service.js';
import type { roleFor } from '../permissions/index.js';
import type { PsdLibrary } from '../psd-library/index.js';
import type { SavedNews } from '../psd-library/service.js';
import { PlaneConnection } from './connection.js';
import { LinkNames } from './link-names.js';
import { registerPlaneLinkRoutes } from './link-routes.js';
import { PlaneLinks } from './links.js';
import { registerPlaneRoutes, type PlaneRouteOptions } from './routes.js';
import { PlaneWork } from './work.js';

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
  roleFor: typeof roleFor;
};

/** Adds the connection to Plane and the links to its tasks to the server. */
export function registerPlane(app: FastifyInstance, options: PlaneModuleOptions) {
  const { db, secret, requireUser, requireFile, library, shareOrigin, files, frameName } = options;
  const connection = new PlaneConnection(db, secret);
  const links = new PlaneLinks(db, connection, shareOrigin);
  const names = new LinkNames({ links, connection, files, frameName });
  registerPlaneRoutes(app, { connection, requireUser });
  const work = new PlaneWork(db, connection, links, library);
  registerPlaneLinkRoutes(app, {
    ...{ connection, links, names, work, files, requireUser, requireFile, library },
    roleFor: options.roleFor,
  });
  /** Whether somebody has to hear of the new version is known right after it was saved. */
  const afterSaving = async ({ asset, userId }: SavedNews) => {
    const user = (await library.team.names([userId])).get(userId);
    if (user) await work.refresh(asset, user, true);
  };
  const stopListening = library.onSaved((news) => {
    // A failed query would repeat its values in the message, so only the event is logged.
    void afterSaving(news).catch(() => app.log.error({ event: 'plane_status_not_read' }));
  });
  app.addHook('onClose', async () => stopListening());
  return {
    beforeFileRemoved: (fileId: string) => links.beforeFileRemoved(fileId),
    renewNames: (...change: Parameters<LinkNames['renew']>) => names.renew(...change),
  };
}
