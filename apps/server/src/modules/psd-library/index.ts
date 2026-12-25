import type { FastifyInstance } from 'fastify';
import type { Database } from '../../db/index.js';
import type { ObjectStorage } from '../../storage/index.js';
import { ProjectService } from '../projects/index.js';
import { psdKind, registerPsdRoutes, type PsdRouteOptions } from './routes.js';
import { PsdLibrary } from './service.js';

export { psdKind, PsdLibrary };

export const PROCESSING_TIMEOUT_MS = 10 * 60_000;

export type PsdLibraryModuleOptions = Omit<PsdRouteOptions, 'library' | 'projects'> & {
  db: Database;
  storage: ObjectStorage;
  dataDir: string;
  /** What the process that reads a file may take, in bytes. */
  memory: number;
};

/** Adds the library to the server. It starts working when the server is ready. */
export async function registerPsdLibrary(
  app: FastifyInstance,
  { db, storage, dataDir, memory, ...routes }: PsdLibraryModuleOptions,
): Promise<PsdLibrary> {
  const limits = { memory, timeoutMs: PROCESSING_TIMEOUT_MS };
  const library = new PsdLibrary({ db, storage, dataDir, limits, log: app.log });
  await registerPsdRoutes(app, { ...routes, library, projects: new ProjectService(db) });
  app.addHook('onReady', () => library.start());
  app.addHook('onClose', () => library.queue.stop());
  return library;
}
