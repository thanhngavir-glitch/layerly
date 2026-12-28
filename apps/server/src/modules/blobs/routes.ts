import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sendObject, type ObjectStorage } from '../../storage/index.js';
import {
  BlobError,
  isBlobHash,
  type BlobErrorCode,
  type BlobStore,
  type TypeCheck,
} from './store.js';

const STATUS: Record<BlobErrorCode, number> = {
  too_large: 413,
  unsupported_type: 415,
  hash_mismatch: 422,
  missing_parts: 409,
  wrong_part: 400,
  too_many_uploads: 429,
  not_found: 404,
};
const CLEANUP_INTERVAL_MS = 3_600_000;

export type BlobRouteOptions<Person extends { id: string }> = {
  /** The address of the files, without a slash at the end. */
  path?: string;
  storage: ObjectStorage;
  store: BlobStore;
  /** Answers the request itself and returns nothing when nobody is signed in. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<Person | undefined>;
  /** Throws when this person may not store files of this type. Without it everybody may. */
  checkType?(user: Person, type: string): void;
};
type UploadParams = { Params: { id: string } };
type PartParams = { Params: { id: string; part: string } };

/** Uploading and reading files. Content is always sent as `application/octet-stream`. */
export async function registerBlobRoutes<Person extends { id: string }>(
  app: FastifyInstance,
  { path = '/api/blobs', storage, store, requireUser, checkType }: BlobRouteOptions<Person>,
): Promise<void> {
  await app.register(async (scope) => {
    // Content goes to disk while it arrives, so it is never held in memory as a whole.
    scope.addContentTypeParser('application/octet-stream', (_request, payload, done) =>
      done(null, payload),
    );
    const contentOf = (request: FastifyRequest): AsyncIterable<Uint8Array> => {
      if (request.headers['content-type'] !== 'application/octet-stream')
        throw new BlobError('unsupported_type', 'Send the file as application/octet-stream.');
      // Closing the connection early would hide the reason for a refusal from the browser.
      return request.raw.iterator({ destroyOnReturn: false });
    };
    const checkFor =
      (user: Person): TypeCheck =>
      (type) =>
        checkType?.(user, type);
    scope.setErrorHandler(async (error, request, reply) => {
      request.raw.resume();
      if (!(error instanceof BlobError)) throw error;
      return reply.code(STATUS[error.code]).send({ error: error.code, message: error.message });
    });

    scope.post(path, async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return request.raw.resume() && reply;
      if (Number(request.headers['content-length']) > store.maxBytes) return refuseLarge(store);
      const expected = request.headers['x-blob-sha256'];
      const hash = isBlobHash(expected) ? expected : undefined;
      const blob = await store.save(contentOf(request), hash, checkFor(user));
      return reply.code(201).send(blob);
    });

    // Fastify answers HEAD requests from the same route.
    scope.get<{ Params: { hash: string } }>(`${path}/:hash`, async (request, reply) => {
      if (!(await requireUser(request, reply))) return reply;
      const blob = await store.find(request.params.hash, true);
      if (!blob) return reply.code(404).send({ error: 'not_found' });
      reply
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('content-disposition', blob.inline ? 'inline' : 'attachment');
      return sendObject(request, reply, {
        storage,
        key: store.keyOf(blob.hash),
        type: blob.type,
        version: blob.hash,
        cacheControl: 'private, max-age=31536000, immutable',
      });
    });

    scope.post(`${path}/uploads`, async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      const { size, sha256 } = (request.body ?? {}) as { size?: unknown; sha256?: unknown };
      if (!Number.isSafeInteger(size) || (size as number) < 1 || !isBlobHash(sha256))
        return reply
          .code(400)
          .send({ error: 'invalid_upload', message: 'Send the size and the SHA-256 of the file.' });
      const blob = await store.find(sha256);
      if (blob) checkFor(user)(blob.type);
      if (blob) return reply.send({ blob: { hash: blob.hash, size: blob.size, type: blob.type } });
      return reply.code(201).send(await store.startUpload(user.id, size as number, sha256));
    });
    scope.get<UploadParams>(`${path}/uploads/:id`, async (request, reply) => {
      const user = await requireUser(request, reply);
      return user ? store.uploadStatus(user.id, request.params.id) : reply;
    });
    scope.put<PartParams>(`${path}/uploads/:id/parts/:part`, async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return request.raw.resume() && reply;
      const { id, part } = request.params;
      return store.savePart(user.id, id, Number(part), contentOf(request), checkFor(user));
    });
    scope.post<UploadParams>(`${path}/uploads/:id/complete`, async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      return reply.code(201).send(await store.completeUpload(user.id, request.params.id, checkFor(user)));
    });
    scope.delete<UploadParams>(`${path}/uploads/:id`, async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return reply;
      await store.cancelUpload(user.id, request.params.id);
      return { ok: true };
    });

    const clean = () =>
      void store.removeExpired().catch((error: unknown) => {
        app.log.error({ event: 'upload_cleanup_failed', error: String(error) });
      });
    let timer: ReturnType<typeof setInterval> | undefined;
    scope.addHook('onReady', async () => {
      clean();
      timer = setInterval(clean, CLEANUP_INTERVAL_MS);
      timer.unref();
    });
    scope.addHook('onClose', async () => clearInterval(timer));
  });
}

function refuseLarge(store: BlobStore): never {
  const limit = Math.floor(store.maxBytes / 1024 / 1024);
  throw new BlobError('too_large', `Files can be up to ${limit} MB.`);
}
