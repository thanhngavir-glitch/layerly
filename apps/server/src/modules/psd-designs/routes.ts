import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FileRecord, User } from '../../db/schema.js';
import { isBlobHash } from '../blobs/index.js';
import { assertMay, NotAllowedError, type roleFor } from '../permissions/index.js';
import type { PsdLibrary } from '../psd-library/index.js';
import { ProcessingError } from '../psd-library/run-worker.js';
import type { PsdAsset } from '../psd-library/tables.js';
import { DesignError, type PsdDesigns } from './service.js';

export type DesignRouteOptions = {
  designs: PsdDesigns;
  library: PsdLibrary;
  roleFor: typeof roleFor;
  /** Both answer the request themselves and return nothing when that is not possible. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<User | undefined>;
  requireFile(request: FastifyRequest, reply: FastifyReply): Promise<FileRecord | undefined>;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_TEXTS = 200;
const MAX_WORDS = 20_000;

export async function registerDesignRoutes(
  app: FastifyInstance,
  { designs, library, roleFor, requireUser, requireFile }: DesignRouteOptions,
): Promise<void> {
  const bodyOf = (request: FastifyRequest) => (request.body ?? {}) as Record<string, unknown>;
  /** Failures that people can do something about. */
  const orExplain = async <T>(reply: FastifyReply, work: () => Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof DesignError)
        return reply.code(409).send({ error: error.code, message: error.message });
      if (!(error instanceof ProcessingError)) throw error;
      app.log.error({ event: 'psd_design_failed', error: error.message, cause: error.cause });
      return reply.code(422).send({ error: 'cannot_draw', message: `${error.message}.` });
    }
  };
  const mayLook = (user: User, { projectId }: Pick<PsdAsset, 'projectId'>) =>
    roleFor(user, { id: projectId }) !== null;

  app.post('/api/psds/:psdId/design', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { psdId = '' } = request.params as Record<string, string>;
    const asset = UUID.test(psdId) ? await library.get(psdId) : undefined;
    if (!asset || !mayLook(user, asset)) return reply.code(404).send({ error: 'not_found' });
    return orExplain(reply, async () => ({ fileId: await designs.open(asset, user) }));
  });

  const requireDesign = async (request: FastifyRequest, reply: FastifyReply) => {
    const file = await requireFile(request, reply);
    const user = file && (await requireUser(request, reply));
    if (!user) return undefined;
    const design = await designs.ofFile(file.id);
    if (!design) {
      await reply.code(404).send({ error: 'not_found', message: 'It does not belong to a PSD.' });
      return undefined;
    }
    return { user, design };
  };

  /** Most design files do not belong to a PSD, so that is a normal answer. */
  app.get('/api/files/:fileId/psd', async (request, reply) => {
    const file = await requireFile(request, reply);
    if (!file) return reply;
    const design = await designs.ofFile(file.id);
    if (!design) return { design: null };
    const { known } = request.query as { known?: unknown };
    designs.catchUpSoon(file.id);
    const state = await designs.state(design, isBlobHash(known) ? known : undefined);
    return { design: state ?? null };
  });

  app.post('/api/files/:fileId/psd/words', async (request, reply) => {
    const access = await requireDesign(request, reply);
    if (!access) return reply;
    const { node, link, words } = bodyOf(request);
    if (typeof node !== 'string' || typeof link !== 'number' || !isWords(words))
      return reply.code(400).send({ error: 'invalid_words', message: 'This text is too long.' });
    return orExplain(reply, async () => {
      const { design } = access;
      const picture = await designs.words(design, { node, link }, words);
      return { ...picture, base: design.baseHash };
    });
  });

  app.post('/api/files/:fileId/psd/save', async (request, reply) => {
    const access = await requireDesign(request, reply);
    if (!access) return reply;
    const { user, design } = access;
    assertMay(user, 'writeLibrary');
    const asset = await library.get(design.assetId);
    if (asset && roleFor(user, { id: asset.projectId }) !== 'editor')
      throw new NotAllowedError('writeLibrary');
    const { agreed, beside } = bodyOf(request);
    const wishes = { agreed: isBlobHash(agreed) ? agreed : null, beside: beside === true };
    return orExplain(reply, async () =>
      reply.code(202).send(await designs.save(design, user, wishes)),
    );
  });

  app.post('/api/files/:fileId/psd/take', async (request, reply) => {
    const access = await requireDesign(request, reply);
    if (!access) return reply;
    const { user, design } = access;
    return orExplain(reply, async () => ({
      copy: (await designs.takeCurrent(design, user)) ?? null,
    }));
  });
}

function isWords(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null) return false;
  const texts = Object.values(value);
  return (
    texts.length <= MAX_TEXTS &&
    texts.every((text) => typeof text === 'string' && text.length <= MAX_WORDS)
  );
}
