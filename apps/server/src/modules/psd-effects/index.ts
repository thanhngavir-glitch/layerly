import { EFFECT_LIMITS } from '@design-studio/effects';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../../db/index.js';
import type { ObjectStorage } from '../../storage/index.js';
import { BlobStore, imageKinds, registerBlobRoutes, type BlobKind } from '../blobs/index.js';
import { assertMay } from '../permissions/index.js';
import { registerEffectRoutes, type EffectRouteOptions } from './routes.js';
import { PsdEffects } from './service.js';

export { countEffects, PsdEffects } from './service.js';

/** Whatever it is, it is only offered as a download. */
const anyKind: BlobKind = {
  type: 'application/octet-stream',
  maxBytes: EFFECT_LIMITS.bytesOf.attachment,
  inline: false,
  matches: () => true,
};

/**
 * The files of effects are kept apart from other files. Pictures there can belong to design files,
 * and nobody can tell whether they still do, so those are never removed. These are.
 */
export const effectFiles = (storage: ObjectStorage, dataDir: string): BlobStore =>
  new BlobStore({
    ...{ storage, dataDir, folder: 'effects' },
    kinds: [...imageKinds(EFFECT_LIMITS.bytesOf.picture), anyKind],
  });

export type PsdEffectsModuleOptions = Omit<EffectRouteOptions, 'effects' | 'files'> & {
  db: Database;
  storage: ObjectStorage;
  dataDir: string;
};

/** Adds the effects on PSDs to the server. */
export async function registerPsdEffects(
  app: FastifyInstance,
  { db, storage, dataDir, ...routes }: PsdEffectsModuleOptions,
): Promise<void> {
  const files = effectFiles(storage, dataDir);
  const effects = new PsdEffects({ db, storage, files });
  await registerBlobRoutes(app, {
    ...{ path: '/api/effect-files', storage, store: files, requireUser: routes.requireUser },
    checkType: (user) => assertMay(user, 'writeLibrary'),
  });
  await registerEffectRoutes(app, { ...routes, effects, files });
  app.addHook('onReady', async () =>
    effects.start((error) =>
      app.log.error({ event: 'effect_cleanup_failed', error: String(error) }),
    ),
  );
  app.addHook('onClose', async () => effects.stop());
}
