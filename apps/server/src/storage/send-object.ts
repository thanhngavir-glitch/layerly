import { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ByteRange, ObjectStorage } from './types.js';

export type SentObject = {
  storage: ObjectStorage;
  key: string;
  type: string;
  /** Changes with the content. */
  version: string;
  cacheControl: string;
};

/** One part of a file. Asking for several at once is allowed to be answered with all of it. */
export function parseRange(header: string, size: number): ByteRange | 'impossible' | undefined {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header) ?? [];
  if (first === undefined || last === undefined || (!first && !last)) return undefined;
  if (!first) {
    const length = Math.min(Number(last), size);
    return length > 0 ? { start: size - length, end: size - 1 } : 'impossible';
  }
  const range = { start: Number(first), end: last ? Math.min(Number(last), size - 1) : size - 1 };
  if (last && Number(last) < range.start) return undefined;
  return range.start < size ? range : 'impossible';
}

/** Answers with an object, a part of it, or that the copy the browser has is still right. */
export async function sendObject(
  { method, headers }: FastifyRequest,
  reply: FastifyReply,
  { storage, key, type, version, cacheControl }: SentObject,
): Promise<FastifyReply> {
  const etag = `"${version}"`;
  const missing = () => reply.code(404).send({ error: 'not_found' });
  const found = () =>
    reply
      .header('etag', etag)
      .header('cache-control', cacheControl)
      .header('x-content-type-options', 'nosniff')
      .header('accept-ranges', 'bytes');
  const sendAll = async () => {
    const object = await storage.read(key);
    if (!object) return missing();
    return found()
      .header('content-type', type)
      .header('content-length', object.size)
      .send(object.stream);
  };

  const isCurrent = headers['if-none-match'] === etag;
  const isSameVersion = !headers['if-range'] || headers['if-range'] === etag;
  if (method === 'GET' && !isCurrent && !(headers.range && isSameVersion)) return sendAll();

  const info = await storage.head(key, true);
  if (!info) return missing();
  if (isCurrent) return found().code(304).send();
  if (method === 'HEAD')
    return found()
      .header('content-type', type)
      .header('content-length', info.size)
      // An empty stream keeps the announced length.
      .send(Readable.from([]));
  const range = parseRange(headers.range!, info.size);
  if (!range) return sendAll();
  if (range === 'impossible')
    return reply.code(416).header('content-range', `bytes */${info.size}`).send();
  const part = await storage.read(key, range);
  if (!part) return missing();
  return found()
    .code(206)
    .header('content-type', type)
    .header('content-range', `bytes ${range.start}-${range.end}/${info.size}`)
    .header('content-length', range.end - range.start + 1)
    .send(part.stream);
}
