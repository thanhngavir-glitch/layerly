import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { collect, StorageError, type ObjectStorage } from '../../storage/index.js';
import { HEAD_BYTES, type BlobKind } from './kinds.js';

export type BlobInfo = { hash: string; size: number; type: string };
export type StoredBlob = BlobInfo & { inline: boolean };
export type UploadStatus = { id: string; size: number; partSize: number; parts: number[] };
export type BlobErrorCode =
  | 'too_large'
  | 'unsupported_type'
  | 'hash_mismatch'
  | 'missing_parts'
  | 'wrong_part'
  | 'too_many_uploads'
  | 'not_found';

export class BlobError extends Error {
  constructor(
    readonly code: BlobErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type BlobStoreOptions = {
  storage: ObjectStorage;
  /** Files are put together here, and stored when they are complete and right. */
  dataDir: string;
  kinds: BlobKind[];
  /** Where the files are in the storage. */
  folder?: string;
  /** Proxies often refuse requests above 100 MB, so large files arrive in parts of this size. */
  partSize?: number;
  /** How long an unfinished upload is kept after its last part. */
  uploadTtlMs?: number;
};
/** Throws when somebody may not store this type. It is asked before the file is kept. */
export type TypeCheck = (type: string) => void;
type Manifest = { size: number; sha256: string; partSize: number; ownerId: string };

const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MANIFEST = 'upload.json';
const MAX_OPEN_UPLOADS = 20;

const FOLDER = 'blobs';
export const blobKey = (hash: string) => `${FOLDER}/${hash}`;

export function isBlobHash(value: unknown): value is string {
  return typeof value === 'string' && HASH.test(value);
}

/**
 * Keeps files under the SHA-256 of their content, so the same file is stored once and never
 * changes. No database is involved.
 */
export class BlobStore {
  readonly partSize: number;
  readonly maxBytes: number;
  private readonly unfinished: string;
  private readonly uploadTtlMs: number;
  private readonly completing = new Map<string, Promise<BlobInfo>>();

  constructor(private readonly options: BlobStoreOptions) {
    this.partSize = options.partSize ?? 32 * 1024 * 1024;
    this.uploadTtlMs = options.uploadTtlMs ?? 24 * 3_600_000;
    this.maxBytes = Math.max(...options.kinds.map((kind) => kind.maxBytes));
    // Backups skip `derived`, and moving a finished file inside one volume is instant.
    this.unfinished = join(options.dataDir, 'derived', 'uploads');
  }

  readonly keyOf = (hash: string): string => `${this.options.folder ?? FOLDER}/${hash}`;

  /** Reads the content once: checks its kind and size, hashes it and stores it. */
  async save(
    content: AsyncIterable<Uint8Array>,
    expectedHash?: string,
    check?: TypeCheck,
  ): Promise<BlobInfo> {
    await mkdir(this.unfinished, { recursive: true });
    const draft = join(this.unfinished, `${randomUUID()}.tmp`);
    const file = await open(draft, 'w');
    try {
      const hash = createHash('sha256');
      let kind: BlobKind | undefined;
      let head = Buffer.alloc(0);
      let size = 0;
      const identify = () => {
        kind = this.kindOf(head);
        if (!kind) throw unsupported();
        check?.(kind.type);
      };
      for await (const chunk of content) {
        size += chunk.length;
        if (!kind) {
          head = Buffer.concat([head, chunk.subarray(0, HEAD_BYTES)]).subarray(0, HEAD_BYTES);
          if (head.length === HEAD_BYTES) identify();
        }
        if (size > (kind?.maxBytes ?? this.maxBytes)) throw tooLarge(kind?.maxBytes ?? this.maxBytes);
        hash.update(chunk);
        await file.writeFile(chunk);
      }
      if (!kind) identify();
      const digest = hash.digest('hex');
      if (expectedHash && digest !== expectedHash)
        throw new BlobError('hash_mismatch', 'The file was damaged on the way. Upload it again.');
      await file.sync();
      await file.close();
      const { storage } = this.options;
      const known = await storage.head(this.keyOf(digest));
      if (known?.size !== size) await storage.adopt(this.keyOf(digest), draft);
      return { hash: digest, size, type: kind!.type };
    } finally {
      await file.close().catch(() => undefined);
      await rm(draft, { force: true });
    }
  }

  /**
   * Describes a stored file. For showing it, `mayBeCached` is good enough. Whoever relies on it
   * being stored has to ask the storage itself.
   */
  async find(hash: string, mayBeCached = false): Promise<StoredBlob | undefined> {
    if (!isBlobHash(hash)) return undefined;
    const { storage } = this.options;
    if (!mayBeCached && !(await storage.head(this.keyOf(hash)))) return undefined;
    const start = await storage.read(this.keyOf(hash), { start: 0, end: HEAD_BYTES - 1 });
    const kind = start && this.kindOf(await collect(start.stream));
    return kind && { hash, size: start.size, type: kind.type, inline: kind.inline };
  }

  // ---- Uploads in parts

  /** Starts an upload, or continues the one this person already has for the same file. */
  async startUpload(ownerId: string, size: number, sha256: string): Promise<UploadStatus> {
    if (size > this.maxBytes) throw tooLarge(this.maxBytes);
    const own: string[] = [];
    for (const id of await this.uploadIds()) {
      const manifest = await this.manifestOf(id);
      if (manifest?.ownerId !== ownerId) continue;
      if (manifest.sha256 === sha256 && manifest.size === size) return this.statusOf(id, manifest);
      own.push(id);
    }
    if (own.length >= MAX_OPEN_UPLOADS)
      throw new BlobError('too_many_uploads', 'Too many uploads are unfinished. Try again later.');
    const id = randomUUID();
    const manifest: Manifest = { size, sha256, partSize: this.partSize, ownerId };
    await mkdir(join(this.unfinished, id), { recursive: true });
    await writeFile(join(this.unfinished, id, MANIFEST), JSON.stringify(manifest));
    return this.statusOf(id, manifest);
  }

  async uploadStatus(ownerId: string, id: string): Promise<UploadStatus> {
    return this.statusOf(id, await this.ownManifest(ownerId, id));
  }

  /** Stores one part. Sending a part again replaces it, so a client may retry freely. */
  async savePart(
    ownerId: string,
    id: string,
    part: number,
    content: AsyncIterable<Uint8Array>,
    check?: TypeCheck,
  ): Promise<UploadStatus> {
    const manifest = await this.ownManifest(ownerId, id);
    await this.checkStarted(id, check);
    const expected = partLength(manifest, part);
    if (!expected) throw new BlobError('wrong_part', 'This part does not belong to the upload.');
    const folder = join(this.unfinished, id);
    const draft = join(folder, `${part}.${randomUUID()}.tmp`);
    const file = await open(draft, 'w');
    try {
      let size = 0;
      let head = Buffer.alloc(0);
      for await (const chunk of content) {
        size += chunk.length;
        if (size > expected) break;
        if (head.length < HEAD_BYTES)
          head = Buffer.concat([head, chunk.subarray(0, HEAD_BYTES)]).subarray(0, HEAD_BYTES);
        await file.writeFile(chunk);
      }
      if (size !== expected)
        throw new BlobError('wrong_part', `Part ${part} must be ${expected} bytes long.`);
      // Saves the time of sending the rest of a file that will be refused.
      if (part === 0) {
        const kind = this.kindOf(head);
        if (!kind) throw unsupported();
        check?.(kind.type);
        if (manifest.size > kind.maxBytes) throw tooLarge(kind.maxBytes);
      }
      await file.close();
      await rename(draft, join(folder, `${part}.part`));
      const now = new Date();
      await utimes(join(folder, MANIFEST), now, now);
    } finally {
      await file.close().catch(() => undefined);
      await rm(draft, { force: true });
    }
    return this.statusOf(id, manifest);
  }

  /** Joins the parts and checks the result against the hash the upload was started with. */
  async completeUpload(ownerId: string, id: string, check?: TypeCheck): Promise<BlobInfo> {
    const running = this.completing.get(id);
    if (running) return running;
    const manifest = await this.ownManifest(ownerId, id);
    await this.checkStarted(id, check);
    const { parts } = await this.statusOf(id, manifest);
    const count = partCount(manifest);
    if (parts.length < count)
      throw new BlobError('missing_parts', `${count - parts.length} parts are missing.`);
    const known = this.completing.get(id);
    if (known) return known;
    const folder = join(this.unfinished, id);
    const joined = async function* () {
      for (let part = 0; part < count; part += 1) yield* createReadStream(join(folder, `${part}.part`));
    };
    const drop = () => rm(folder, { recursive: true, force: true });
    const completion = this.save(joined(), manifest.sha256)
      .then(
        async (blob) => {
          await drop();
          return blob;
        },
        async (error: unknown) => {
          // Joined parts that are wrong stay wrong. When only the storage is away, they are kept,
          // and nobody has to send them again.
          if (!(error instanceof StorageError)) await drop();
          throw error;
        },
      )
      .finally(() => this.completing.delete(id));
    this.completing.set(id, completion);
    return completion;
  }

  async cancelUpload(ownerId: string, id: string): Promise<void> {
    await this.ownManifest(ownerId, id);
    await rm(join(this.unfinished, id), { recursive: true, force: true });
  }

  /** Deletes uploads nobody continued, and what an interrupted request left behind. */
  async removeExpired(now = Date.now()): Promise<number> {
    let removed = 0;
    for (const name of await readdir(this.unfinished).catch(() => [])) {
      const path = join(this.unfinished, name);
      const info =
        (await stat(join(path, MANIFEST)).catch(() => undefined)) ??
        (await stat(path).catch(() => undefined));
      if (!info || now - info.mtimeMs < this.uploadTtlMs || this.completing.has(name)) continue;
      await rm(path, { recursive: true, force: true });
      removed += 1;
    }
    return removed;
  }

  // ---- Helpers

  /** The first part tells what kind of file the others belong to. */
  private async checkStarted(id: string, check: TypeCheck | undefined): Promise<void> {
    const first = createReadStream(join(this.unfinished, id, '0.part'), { end: HEAD_BYTES - 1 });
    const kind = this.kindOf(await collect(first).catch(() => Buffer.alloc(0)));
    if (kind) check?.(kind.type);
  }

  private kindOf(head: Buffer): BlobKind | undefined {
    return this.options.kinds.find((kind) => kind.matches(head));
  }

  private async uploadIds(): Promise<string[]> {
    return (await readdir(this.unfinished).catch(() => [])).filter((name) => UUID.test(name));
  }

  private async manifestOf(id: string): Promise<Manifest | undefined> {
    if (!UUID.test(id)) return undefined;
    const text = await readFile(join(this.unfinished, id, MANIFEST), 'utf8').catch(() => undefined);
    return text === undefined ? undefined : (JSON.parse(text) as Manifest);
  }

  /** Other people's uploads look the same as missing ones. */
  private async ownManifest(ownerId: string, id: string): Promise<Manifest> {
    const manifest = await this.manifestOf(id);
    if (manifest?.ownerId !== ownerId) throw notFound();
    return manifest;
  }

  private async statusOf(id: string, manifest: Manifest): Promise<UploadStatus> {
    const names = await readdir(join(this.unfinished, id)).catch(() => []);
    const parts = names
      .flatMap((name) => /^(\d+)\.part$/.exec(name)?.[1] ?? [])
      .map(Number)
      .sort((a, b) => a - b);
    return { id, size: manifest.size, partSize: manifest.partSize, parts };
  }
}

function partCount({ size, partSize }: Manifest): number {
  return Math.ceil(size / partSize);
}

function partLength(manifest: Manifest, part: number): number {
  if (!Number.isInteger(part) || part < 0 || part >= partCount(manifest)) return 0;
  return Math.min(manifest.partSize, manifest.size - part * manifest.partSize);
}

const notFound = () => new BlobError('not_found', 'This upload no longer exists.');
const unsupported = () => new BlobError('unsupported_type', 'This type of file is not supported.');
const tooLarge = (limit: number) =>
  new BlobError('too_large', `Files can be up to ${Math.floor(limit / 1024 / 1024)} MB.`);
