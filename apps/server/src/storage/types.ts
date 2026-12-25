import type { Readable } from 'node:stream';

export type ObjectInfo = { size: number; modifiedAt: Date };
export type ListedObject = ObjectInfo & { key: string };
/** Both ends are included, like in HTTP. */
export type ByteRange = { start: number; end: number };
/** `size` is that of the whole object, also when only a part of it is read. */
export type OpenedObject = { size: number; stream: Readable };
export type Content = Uint8Array | AsyncIterable<Uint8Array>;
/** Objects as files under their names in `path`. They may only be read, until `release`. */
export type Checkout = { path: string; release(): Promise<void> };

/**
 * The storage did not do what it was asked for, which says nothing about whether an object exists.
 * The message is safe to show and to log.
 */
export class StorageError extends Error {}

/**
 * Where everything lasting is kept, except for what is in the database. Keys look like paths. A
 * new object can be seen when it is complete and not before.
 *
 * "Not there" is an answer and comes back as `undefined`. Every other problem is a `StorageError`,
 * so that nobody mistakes a lost connection for lost data.
 */
export interface ObjectStorage {
  readonly driver: 'local' | 's3';
  /** Rejects with a reason a person can act on when the storage cannot be used. */
  check(): Promise<void>;
  write(key: string, content: Content): Promise<void>;
  /** Takes over a finished file from the data folder. The file is gone afterwards. */
  adopt(key: string, file: string): Promise<void>;
  read(key: string, range?: ByteRange): Promise<OpenedObject | undefined>;
  /** With `mayBeCached` a copy on this computer is proof enough. */
  head(key: string, mayBeCached?: boolean): Promise<ObjectInfo | undefined>;
  /** Removing what is not there is fine. */
  remove(key: string): Promise<void>;
  /** Removes everything whose key starts with this folder. */
  removeFolder(folder: string): Promise<void>;
  list(prefix: string): AsyncIterable<ListedObject>;
  /** For programs that need files. Returns nothing when one of the objects is missing. */
  checkout(folder: string, names: readonly string[]): Promise<Checkout | undefined>;
  /** What the database remembers an object by. */
  address(key: string): string;
  /** Removes what interrupted work left behind. */
  cleanUp(): Promise<void>;
}

const KEY = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/;

/** Keys are made by the server. This keeps a mistake there from reaching other files. */
export function assertKey(key: string): void {
  if (!KEY.test(key)) throw new Error('This is not a valid storage key');
}

export async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Reads a small object into memory. */
export async function readAll(
  storage: Pick<ObjectStorage, 'read'>,
  key: string,
): Promise<Buffer | undefined> {
  const object = await storage.read(key);
  return object && collect(object.stream);
}

/** Works on many things, but only on some of them at the same time. Leaves nothing running. */
export async function eachOf<T>(
  items: Iterable<T>,
  atOnce: number,
  work: (item: T) => Promise<unknown>,
): Promise<void> {
  const waiting = items[Symbol.iterator]();
  let failure: { error: unknown } | undefined;
  const worker = async () => {
    for (let next = waiting.next(); !next.done && !failure; next = waiting.next())
      await work(next.value).catch((error: unknown) => (failure ??= { error }));
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  if (failure) throw failure.error;
}
