import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { User } from '../../db/schema.js';
import {
  answerCommentErrors,
  commentInput,
  readSchema,
  registerThreadRoutes,
  threadOf,
} from '../comments/index.js';
import { assertMay, type roleFor } from '../permissions/index.js';
import type { SavedLately } from './reviews.js';
import type { PsdLibrary } from './service.js';
import type { PsdAsset, PsdVersion } from './tables.js';

type Access = { user: User; found: PsdAsset };
/** All of them answer the request themselves and return nothing when it is refused. */
export type ReviewRouteOptions = {
  library: PsdLibrary;
  roleFor: typeof roleFor;
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<User | undefined>;
  requireAsset(request: FastifyRequest, reply: FastifyReply): Promise<Access | undefined>;
  requireVersion(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<(Access & { version: PsdVersion }) | undefined>;
  /** Versions as everybody may see them, in the same order. */
  publicVersions(saved: readonly SavedLately[]): Promise<object[]>;
};

const share = z.number().min(0).max(1);
const startSchema = z.union([
  z.object({ ...commentInput, x: share, y: share }),
  z.object({ ...commentInput, x: z.null().optional(), y: z.null().optional() }),
]);
const changeSchema = z.object({ resolved: z.boolean() });
const seenSchema = z.object({ until: z.string().datetime() });
const PAGE = 50;
const MAX_PAGE = 500;
const feedSchema = z.object({
  open: z.literal('1').optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(PAGE),
});

/** Comments on versions, and the list of what was saved lately. */
export async function registerReviewRoutes(
  app: FastifyInstance,
  options: ReviewRouteOptions,
): Promise<void> {
  const { library, requireUser, requireAsset, requireVersion } = options;
  const { reviews } = library;

  await app.register(async (scope) => {
    answerCommentErrors(scope);
    const path = '/api/psds/:psdId/comments';

    scope.get(path, async (request, reply) => {
      const access = await requireAsset(request, reply);
      if (!access) return reply;
      const [threads, people, versions] = await Promise.all([
        reviews.list(access.found.id),
        reviews.people(),
        library.discussedVersions(access.found.id),
      ]);
      return { threads, people, versions };
    });
    scope.post('/api/psds/:psdId/versions/:versionId/comments', async (request, reply) => {
      const access = await requireVersion(request, reply);
      if (!access) return reply;
      assertMay(access.user, 'startComments');
      const { user, found: asset, version } = access;
      const { x, y, ...text } = startSchema.parse(request.body);
      const place = typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined;
      const { thread } = await reviews.start(asset.id, version.id, user, place, text);
      library.commented(asset.projectId);
      return reply.code(201).send(thread);
    });
    scope.patch(`${path}/:threadId`, async (request, reply) => {
      const access = await requireAsset(request, reply);
      if (!access) return reply;
      const { user, found: asset } = access;
      const { threadId } = threadOf(request);
      const { resolved } = changeSchema.parse(request.body);
      const thread = await reviews.resolve(asset.id, threadId, user, resolved);
      library.commented(asset.projectId);
      return thread;
    });
    registerThreadRoutes(scope, {
      path,
      service: reviews,
      enter: async (request, reply) => {
        const access = await requireAsset(request, reply);
        return access && { actor: access.user, owner: access.found };
      },
      announce: ({ projectId }) => library.commented(projectId),
    });

    scope.get('/api/psds/comments/notices', async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      const notices = await reviews.noticesFor(user.id);
      return notices.filter(({ psd }) => options.roleFor(user, { id: psd.projectId }));
    });
    scope.post('/api/psds/comments/notices/read', async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      await reviews.markRead(user.id, readSchema.parse(request.body ?? {}).threadId);
      return { ok: true };
    });
  });

  // ---- What was saved lately

  const invalid = (reply: FastifyReply) =>
    reply.code(400).send({ error: 'invalid_request', message: 'This list cannot be shown.' });
  const requireReviewer = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireUser(request, reply);
    if (user) assertMay(user, 'review');
    return user;
  };
  app.get('/api/psds/reviews', async (request, reply) => {
    const user = await requireReviewer(request, reply);
    if (!user) return reply;
    const query = feedSchema.safeParse(request.query);
    if (!query.success) return invalid(reply);
    const { limit, open } = query.data;
    const saved = await reviews.savedLately(limit + 1, open === '1');
    const shown = saved
      .slice(0, limit)
      .filter(({ asset }) => options.roleFor(user, { id: asset.projectId }));
    const versions = await options.publicVersions(shown);
    return {
      versions: shown.map(({ asset, folder }, index) => ({
        ...versions[index],
        psd: { id: asset.id, projectId: asset.projectId, name: asset.name, status: asset.status },
        folder,
      })),
      hasMore: saved.length > limit,
      seenAt: user.reviewsSeenAt,
    };
  });
  /** Files with old versions that would go when somebody picks one. */
  app.get('/api/psds/reviews/waiting', async (request, reply) => {
    const user = await requireReviewer(request, reply);
    if (!user) return reply;
    return (await library.waitingForPick())
      .filter(({ asset }) => options.roleFor(user, { id: asset.projectId }))
      .map(({ asset: { id, projectId, name, hash, status }, ...rest }) => ({
        psd: { id, projectId, name, hash, status },
        ...rest,
      }));
  });
  app.post('/api/psds/reviews/seen', async (request, reply) => {
    const user = await requireReviewer(request, reply);
    if (!user) return reply;
    const body = seenSchema.safeParse(request.body);
    if (!body.success) return invalid(reply);
    await reviews.markSeen(user.id, new Date(body.data.until));
    return { ok: true };
  });
}
