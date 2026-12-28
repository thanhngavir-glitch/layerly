import type { FastifyInstance } from 'fastify';
import type { ServerConfig } from '../../config.js';
import type { Database } from '../../db/index.js';
import type { ObjectStorage } from '../../storage/index.js';
import { ProjectService } from '../projects/index.js';
import { attachment, PSD_TYPE, psdKind, registerPsdRoutes, type PsdRouteOptions } from './routes.js';
import { PsdLibrary, type PsdLibraryOptions } from './service.js';

export { attachment, PSD_TYPE, psdKind, PsdLibrary };

export const PROCESSING_TIMEOUT_MS = 10 * 60_000;

/** What the settings say about versions, for the server and for the maintenance script. */
export const psdVersionSettings = (
  config: Pick<
    ServerConfig,
    'PSD_VERSIONS_KEEP' | 'PSD_VERSIONS_DAYS' | 'PSD_PICK_DAYS' | 'PSD_EDIT_MINUTES'
  >,
) => ({
  versions: {
    keep: config.PSD_VERSIONS_KEEP,
    days: config.PSD_VERSIONS_DAYS,
    pickDays: config.PSD_PICK_DAYS,
  },
  editMinutes: config.PSD_EDIT_MINUTES,
});

export type PsdLibraryModuleOptions = Omit<PsdRouteOptions, 'library' | 'projects'> & {
  db: Database;
  storage: ObjectStorage;
  dataDir: string;
  /** What the process that reads a file may take, in bytes. */
  memory: number;
} & Pick<PsdLibraryOptions, 'versions' | 'editMinutes'>;

/** Adds the library to the server. It starts working when the server is ready. */
export async function registerPsdLibrary(
  app: FastifyInstance,
  { db, storage, dataDir, memory, versions, editMinutes, ...routes }: PsdLibraryModuleOptions,
): Promise<PsdLibrary> {
  const limits = { memory, timeoutMs: PROCESSING_TIMEOUT_MS };
  const log = app.log;
  const library = new PsdLibrary({ db, storage, dataDir, limits, versions, editMinutes, log });
  await registerPsdRoutes(app, { ...routes, library, projects: new ProjectService(db) });
  app.addHook('onReady', () => library.start());
  app.addHook('onClose', () => library.stop());
  return library;
}
