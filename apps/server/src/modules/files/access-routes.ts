import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FileRecord, User } from '../../db/schema.js';
import type { FileAccessService } from './access.js';

export type FileAccessRouteOptions = {
  access: FileAccessService;
  /** Both answer the request themselves and return nothing when it is refused. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<User | undefined>;
  requireFile(request: FastifyRequest, reply: FastifyReply): Promise<FileRecord | undefined>;
  /** Runs once the choice is stored. */
  onChange(file: FileRecord, user: User, request: FastifyRequest): void;
};

const changeSchema = z.object({ isPrivate: z.boolean() });

/** Who can open a design file. Everyone who can open it sees that, and only its owner decides. */
export function registerFileAccessRoutes(
  app: FastifyInstance,
  { access, requireUser, requireFile, onChange }: FileAccessRouteOptions,
): void {
  const path = '/api/files/:fileId/access';
  app.get(path, async (request, reply) => {
    const file = await requireFile(request, reply);
    return file ? access.of(file) : reply;
  });
  app.put(path, async (request, reply) => {
    const user = await requireUser(request, reply);
    const file = user && (await requireFile(request, reply));
    if (!file) return reply;
    if (file.ownerId !== user.id)
      return reply
        .code(403)
        .send({ error: 'owner_only', message: 'Only the owner can change who can open this file.' });
    const body = changeSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
    const changed = await access.setPrivate(file.id, body.data.isPrivate);
    if (!changed)
      return reply.code(409).send({
        error: 'belongs_to_psd',
        message: 'This file belongs to a PSD that the whole team works on, so it stays public.',
      });
    onChange(changed, user, request);
    return access.of(changed);
  });
}
