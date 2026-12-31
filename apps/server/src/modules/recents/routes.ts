import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FileRecord, User } from '../../db/schema.js';
import type { roleFor } from '../permissions/index.js';
import type { PsdLibrary } from '../psd-library/index.js';
import type { Opened, Recents } from './service.js';

export type RecentsRouteOptions = {
  library: PsdLibrary;
  roleFor: typeof roleFor;
  /** Both answer the request themselves and return nothing when that is not possible. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<User | undefined>;
  requireFile(request: FastifyRequest, reply: FastifyReply): Promise<FileRecord | undefined>;
  /** When the picture of a design file was made. */
  thumbnailAt(fileId: string): Promise<number | undefined>;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function registerRecentsRoutes(
  app: FastifyInstance,
  recents: Recents,
  { library, roleFor, requireUser, requireFile, thumbnailAt }: RecentsRouteOptions,
): void {
  app.get('/api/recents', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    return Promise.all(
      (await recents.list(user)).map(async ({ openedAt, maker, ...entry }) => {
        if ('psd' in entry) {
          const { id, name, hash, status } = entry.psd;
          return { kind: 'psd', id, name, openedAt, maker, hash, status };
        }
        const { id } = entry.file;
        return { kind: 'file', ...entry.file, openedAt, maker, thumbnailAt: await thumbnailAt(id) };
      }),
    );
  });

  /**
   * The pages say when somebody opens a file. Reading a file does not count, because pages also do
   * that by themselves, for example for a picture or after a change.
   */
  app.post('/api/files/:fileId/opened', async (request, reply) => {
    const user = await requireUser(request, reply);
    const file = user && (await requireFile(request, reply));
    if (!file) return reply;
    await recents.remember(user.id, { fileId: file.id });
    return { ok: true };
  });
  app.post('/api/psds/:psdId/opened', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { psdId } = request.params as { psdId: string };
    const psd = UUID.test(psdId) ? await library.get(psdId) : undefined;
    if (!psd || roleFor(user, { id: psd.projectId }) === null)
      return reply.code(404).send({ error: 'not_found' });
    await recents.remember(user.id, { psdId: psd.id });
    return { ok: true };
  });

  const forget = async (
    request: FastifyRequest,
    reply: FastifyReply,
    opened: (id: string) => Opened,
  ) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: 'not_found' });
    await recents.forget(user.id, opened(id));
    return { ok: true };
  };
  app.delete('/api/recents/files/:id', (request, reply) =>
    forget(request, reply, (fileId) => ({ fileId })),
  );
  app.delete('/api/recents/psds/:id', (request, reply) =>
    forget(request, reply, (psdId) => ({ psdId })),
  );
}
