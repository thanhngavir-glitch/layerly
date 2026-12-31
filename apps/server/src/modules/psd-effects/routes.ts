import { Readable } from 'node:stream';
import {
  EFFECT_KINDS,
  EFFECT_LIMITS,
  EffectError,
  FILE_ROLES,
  LOOK_LIMITS,
  packEffects,
  PLACEMENT_FILE,
  placementText,
} from '@design-studio/effects';
import { safeFileName, type PsdManifest } from '@design-studio/psd-io';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { User } from '../../db/schema.js';
import { readAll } from '../../storage/index.js';
import { isBlobHash, type BlobStore } from '../blobs/index.js';
import { NotAllowedError, type Role, type roleFor } from '../permissions/index.js';
import { attachment, type PsdLibrary } from '../psd-library/index.js';
import type { PsdAsset } from '../psd-library/tables.js';
import { archiveOf, fitsInArchive } from './archive.js';
import { MissingFileError, type PsdEffects } from './service.js';

export type EffectRouteOptions = {
  effects: PsdEffects;
  files: BlobStore;
  library: PsdLibrary;
  roleFor: typeof roleFor;
  /** Answers the request itself and returns nothing when nobody is signed in. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<User | undefined>;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PATH = '/api/psds/:psdId/effects';
/** A thousand files with long names. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const { place, scale, speed, fps, delay } = LOOK_LIMITS;
const within = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max);
const text = (length: number) => z.string().max(length);
const label = z.string().trim().min(1).max(200);
const lookSchema = z
  .strictObject({
    x: z.number().min(-place).max(place),
    y: z.number().min(-place).max(place),
    scale: within(scale),
    rotation: z.number().min(-3600).max(3600),
    opacity: z.number().min(0).max(1),
    blend: z.enum(['normal', 'additive']),
    speed: within(speed),
    isLoop: z.boolean(),
    delay: z.number().min(0).max(delay),
    isHidden: z.boolean(),
    anchor: z
      .strictObject({
        side: z.enum(['above', 'below']),
        photoshopId: z.number().int().optional(),
        path: z.array(text(1000)).min(1).max(100),
        nth: z.number().int().min(0).max(100_000),
      })
      .nullable(),
    order: z.number().min(-1e9).max(1e9),
    fps: within(fps),
    animation: text(500).nullable(),
    skin: text(500).nullable(),
    isPremultiplied: z.boolean(),
  })
  .partial();
const newSchema = z.strictObject({
  kind: z.enum(EFFECT_KINDS),
  name: label,
  look: lookSchema.default({}),
  files: z
    .array(
      z.strictObject({
        role: z.enum(FILE_ROLES),
        name: text(500).min(1),
        hash: z.string().refine(isBlobHash),
      }),
    )
    .max(EFFECT_LIMITS.files),
});
const changeSchema = z.strictObject({ name: label.optional(), look: lookSchema.optional() });

export async function registerEffectRoutes(
  app: FastifyInstance,
  { effects, files, library, roleFor, requireUser }: EffectRouteOptions,
): Promise<void> {
  const params = (request: FastifyRequest) => request.params as Record<string, string>;
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'not_found' });
  /** Answers the request itself when there is no such file or the person may not do that. */
  const enter = async (request: FastifyRequest, reply: FastifyReply, needed: Role) => {
    const user = await requireUser(request, reply);
    if (!user) return undefined;
    const { psdId = '' } = params(request);
    const asset = UUID.test(psdId) ? await library.get(psdId) : undefined;
    const role = asset && roleFor(user, { id: asset.projectId });
    if (!asset || !role) {
      await notFound(reply);
      return undefined;
    }
    if (needed === 'editor' && role !== 'editor') throw new NotAllowedError('writeLibrary');
    return { user, asset };
  };
  /** The same for one of its effects. */
  const enterEffect = async (request: FastifyRequest, reply: FastifyReply) => {
    const access = await enter(request, reply, 'editor');
    if (!access) return undefined;
    const { effectId = '' } = params(request);
    if (UUID.test(effectId)) return { ...access, effectId };
    await notFound(reply);
    return undefined;
  };
  /** Tells everyone who has the file open, and answers. */
  const announce = <T>(reply: FastifyReply, { projectId }: PsdAsset, changed: T | undefined) => {
    if (!changed) return notFound(reply);
    library.effectsChanged(projectId);
    return changed;
  };

  await app.register(async (scope) => {
    scope.setErrorHandler(async (error, _request, reply) => {
      if (error instanceof EffectError)
        return reply.code(422).send({ error: 'invalid_effect', message: error.message });
      if (error instanceof MissingFileError)
        return reply
          .code(400)
          .send({ error: 'no_content', message: 'Upload the files of the effect first.' });
      if (error instanceof z.ZodError)
        return reply
          .code(400)
          .send({ error: 'invalid_request', message: 'The effect cannot be saved like this.' });
      throw error;
    });

    scope.get(PATH, async (request, reply) => {
      const access = await enter(request, reply, 'viewer');
      return access ? { effects: await effects.list(access.asset.id) } : reply;
    });
    scope.post(PATH, { bodyLimit: MAX_BODY_BYTES }, async (request, reply) => {
      const access = await enter(request, reply, 'editor');
      if (!access) return reply;
      const { asset, user } = access;
      const added = await effects.add(asset.id, newSchema.parse(request.body), user.id);
      reply.code(201);
      return announce(reply, asset, added);
    });
    scope.patch(`${PATH}/:effectId`, async (request, reply) => {
      const access = await enterEffect(request, reply);
      if (!access) return reply;
      const { asset, effectId } = access;
      const change = changeSchema.parse(request.body);
      return announce(reply, asset, await effects.change(asset.id, effectId, change));
    });
    scope.delete(`${PATH}/:effectId`, async (request, reply) => {
      const access = await enterEffect(request, reply);
      if (!access) return reply;
      const { asset, effectId } = access;
      const isGone = await effects.remove(asset.id, effectId);
      return announce(reply, asset, isGone ? { ok: true } : undefined);
    });
    scope.post(`${PATH}/:effectId/restore`, async (request, reply) => {
      const access = await enterEffect(request, reply);
      if (!access) return reply;
      const { asset, effectId } = access;
      return announce(reply, asset, await effects.restore(asset.id, effectId));
    });

    /** The original files, and a text that says where they belong. `only` names some of the effects. */
    scope.get(`${PATH}/export`, async (request, reply) => {
      const access = await enter(request, reply, 'viewer');
      if (!access) return reply;
      const { asset } = access;
      const { name, width, height } = asset;
      const all = await effects.list(asset.id);
      const { only } = request.query as { only?: unknown };
      const wanted = new Set(typeof only === 'string' ? only.split(',') : all.map(({ id }) => id));
      const chosen = all.filter(({ id }) => wanted.has(id));
      if (chosen.length === 0) return notFound(reply);
      const manifest = await readAll(library.storage.objects, library.storage.manifest(asset.hash));
      const layers = manifest && (JSON.parse(manifest.toString()) as PsdManifest).children;
      const packed = packEffects({ name, width, height, layers }, all, wanted);
      if (!fitsInArchive(packed.files))
        return reply.code(413).send({
          error: 'too_large',
          message: 'These effects are too large for one archive. Export them one by one.',
        });
      const document = safeFileName(name.replace(/\.[^.]*$/, ''), 'Effects');
      const title = chosen.length === 1 ? safeFileName(chosen[0]!.name, 'Effect') : document;
      const placement = { path: PLACEMENT_FILE, text: placementText(packed.description) };
      const { objects } = library.storage;
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', attachment(`${title} effects.zip`))
        .header('cache-control', 'no-store')
        .send(Readable.from(archiveOf(objects, files.keyOf, packed.files, placement)));
    });
  });
}
