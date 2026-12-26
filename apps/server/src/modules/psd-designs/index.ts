import type { FastifyInstance } from 'fastify';
import { PROCESSING_TIMEOUT_MS } from '../psd-library/index.js';
import { FontIndex, SYSTEM_FONTS } from './fonts.js';
import { registerDesignRoutes, type DesignRouteOptions } from './routes.js';
import { PsdDesigns, type DesignsOptions } from './service.js';

export type { PsdDesigns };

export type PsdDesignsModuleOptions = Omit<DesignRouteOptions, 'designs'> &
  Omit<DesignsOptions, 'fonts' | 'limits' | 'log'> & {
    /** Empty for those of the system. */
    fontFolders: readonly string[];
    /** What the process that reads a file may take, in bytes. */
    memory: number;
  };

/** Adds the design files of PSDs to the server. */
export async function registerPsdDesigns(
  app: FastifyInstance,
  { memory, fontFolders, roleFor, requireUser, requireFile, ...options }: PsdDesignsModuleOptions,
): Promise<PsdDesigns> {
  const folders = fontFolders.length > 0 ? fontFolders : SYSTEM_FONTS;
  const designs = new PsdDesigns({
    ...options,
    fonts: new FontIndex([options.bundledFonts, ...folders]),
    limits: { memory, timeoutMs: PROCESSING_TIMEOUT_MS },
    log: app.log,
  });
  const { library } = options;
  await registerDesignRoutes(app, { designs, library, roleFor, requireUser, requireFile });
  app.addHook('onReady', () => designs.start());
  app.addHook('onClose', () => designs.stop());
  return designs;
}
