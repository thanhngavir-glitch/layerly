import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  type ListMultipartUploadsCommandOutput,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { DiskCache } from './disk-cache.js';
import {
  assertKey,
  eachOf,
  StorageError,
  type ByteRange,
  type Checkout,
  type Content,
  type ListedObject,
  type ObjectInfo,
  type ObjectStorage,
  type OpenedObject,
} from './types.js';

export type S3Settings = {
  /** Empty for AWS itself. */
  endpoint?: string;
  region: string;
  bucket: string;
  /** Lets several apps share a bucket. Empty, or it ends with a slash. */
  prefix: string;
  /** Without it the SDK looks for credentials in its usual places. */
  credentials?: { accessKeyId: string; secretAccessKey: string };
  forcePathStyle: boolean;
};
export type S3StorageOptions = S3Settings & {
  /** Where files in progress and copies are kept on this computer. */
  workDir: string;
  cacheBytes: number;
  /** How long a connection may be silent. */
  timeoutMs?: number;
  /** How often a request is sent before giving up. */
  attempts?: number;
};

const PART_BYTES = 16 * 1024 * 1024;
const AT_ONCE = 16;
const ABANDONED_AFTER_MS = 24 * 3_600_000;
/** These never change under their key. */
const IS_FIXED = /^(blobs|snapshots|derived\/psd)\//;

type Failure = { name?: string; code?: string; $metadata?: { httpStatusCode?: number } };
const statusOf = (error: unknown) => (error as Failure).$metadata?.httpStatusCode;
/** Errors of the SDK can repeat the key that was used, so only these parts of them are passed on. */
const nameOf = (error: unknown) => {
  const { name, code } = error as Failure;
  const label = [code, name].find((each) => each && each !== 'Error') ?? 'unknown problem';
  return [label, statusOf(error)].filter(Boolean).join(' ');
};

function failed(error: unknown): never {
  if (error instanceof StorageError) throw error;
  throw new StorageError(`The S3 storage did not answer as expected (${nameOf(error)})`);
}
function unlessMissing(error: unknown): undefined {
  if (statusOf(error) === 404 && (error as Failure).name !== 'NoSuchBucket') return undefined;
  return failed(error);
}

/** What to change, for the person who wrote the settings. */
function explain(error: unknown): StorageError {
  const { name = '', code } = error as Failure;
  const status = statusOf(error);
  const reason =
    name === 'NoSuchBucket'
      ? 'The bucket in S3_BUCKET does not exist'
      : name === 'InvalidAccessKeyId'
        ? 'S3_ACCESS_KEY_ID is not known there'
        : name === 'SignatureDoesNotMatch'
          ? 'S3_SECRET_ACCESS_KEY does not belong to S3_ACCESS_KEY_ID'
          : name === 'CredentialsProviderError'
            ? 'No credentials were found. Set S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY'
            : status === 301 || name === 'AuthorizationHeaderMalformed'
              ? 'The bucket in S3_BUCKET is not in the region in S3_REGION'
              : status === 403
                ? 'These credentials may not list the bucket in S3_BUCKET'
                : code || !status
                  ? 'The address in S3_ENDPOINT cannot be reached'
                  : 'The S3 storage cannot be used';
  return new StorageError(`${reason} (${nameOf(error)})`);
}

/**
 * Keeps objects in a bucket of S3 or a service that works the same way. The bucket stays private:
 * people get everything through the server, which checks who they are.
 */
export class S3Storage implements ObjectStorage {
  readonly driver = 's3';
  private readonly client: S3Client;
  private readonly cache: DiskCache;
  private readonly temporary: string;
  private readonly startedAt = Date.now();

  constructor(private readonly options: S3StorageOptions) {
    const { endpoint, region, bucket, prefix, credentials, forcePathStyle } = options;
    const timeout = options.timeoutMs ?? 30_000;
    this.client = new S3Client({
      region,
      forcePathStyle,
      ...(endpoint ? { endpoint } : {}),
      ...(credentials ? { credentials } : {}),
      maxAttempts: options.attempts ?? 3,
      // Several services refuse the checksums that newer versions of the SDK add by themselves.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: {
        connectionTimeout: Math.min(5000, timeout),
        socketTimeout: timeout,
        httpAgent: { keepAlive: true, maxSockets: 128 },
        httpsAgent: { keepAlive: true, maxSockets: 128 },
      },
    });
    this.sendDigests();
    // Copies from another bucket would hide that something is missing in this one.
    const place = createHash('sha256').update([endpoint, bucket, prefix].join('\n')).digest('hex');
    this.cache = new DiskCache(
      join(options.workDir, 'cache', place.slice(0, 12)),
      options.cacheBytes,
    );
    this.temporary = join(options.workDir, 'checkouts');
  }

  async check(): Promise<void> {
    const { bucket: Bucket, prefix: Prefix } = this.options;
    await this.client
      .send(new ListObjectsV2Command({ Bucket, Prefix, MaxKeys: 1 }))
      .catch((error: unknown) => Promise.reject(explain(error)));
  }

  async write(key: string, content: Content): Promise<void> {
    const body = content instanceof Uint8Array ? Buffer.from(content) : Readable.from(content);
    await this.upload(key, body);
    await this.cache.remove(key);
  }

  async adopt(key: string, file: string): Promise<void> {
    const { size } = await stat(file);
    await this.upload(key, createReadStream(file, { highWaterMark: 1024 * 1024 }));
    // One request is all or nothing. The end of an upload in parts deserves another look.
    if (size > PART_BYTES && (await this.head(key))?.size !== size)
      throw new StorageError('The S3 storage kept a file that is not complete');
    if (IS_FIXED.test(key)) await this.cache.adopt(key, file);
    await rm(file, { force: true });
  }

  async read(key: string, range?: ByteRange): Promise<OpenedObject | undefined> {
    const copy = IS_FIXED.test(key) ? await this.cache.open(key, range) : undefined;
    if (copy) return copy;
    const Range = range && `bytes=${range.start}-${range.end}`;
    const reply = await this.client
      .send(new GetObjectCommand({ ...this.place(key), Range }))
      .catch((error: unknown) => {
        // There is nothing at this position, as in an empty object.
        if (statusOf(error) === 416) return { Body: Readable.from([]), ContentLength: 0 };
        return unlessMissing(error);
      });
    if (!reply) return undefined;
    const length = reply.ContentLength ?? 0;
    const total = 'ContentRange' in reply && Number(reply.ContentRange?.split('/')[1]);
    const size = total || length;
    const stream = complete(reply.Body as Readable, length);
    return { size, stream: !range && IS_FIXED.test(key) ? this.cache.fill(key, size, stream) : stream };
  }

  async head(key: string, mayBeCached = false): Promise<ObjectInfo | undefined> {
    const copy = mayBeCached && IS_FIXED.test(key) ? await this.cache.head(key) : undefined;
    if (copy) return copy;
    const reply = await this.client
      .send(new HeadObjectCommand(this.place(key)))
      .catch(unlessMissing);
    return reply && { size: reply.ContentLength ?? 0, modifiedAt: reply.LastModified ?? new Date(0) };
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand(this.place(key))).catch(unlessMissing);
    await this.cache.remove(key);
  }

  /** One by one, because not every service can delete several at once. */
  async removeFolder(folder: string): Promise<void> {
    const keys: string[] = [];
    for await (const { key } of this.list(`${folder}/`)) keys.push(key);
    await eachOf(keys, AT_ONCE, (key) => this.remove(key));
    await this.cache.removeFolder(folder);
  }

  async *list(prefix: string): AsyncIterable<ListedObject> {
    const { bucket: Bucket, prefix: own } = this.options;
    let ContinuationToken: string | undefined;
    do {
      const page = await this.client
        .send(new ListObjectsV2Command({ Bucket, Prefix: own + prefix, ContinuationToken }))
        .catch(failed);
      for (const { Key, Size, LastModified } of page.Contents ?? [])
        yield {
          key: Key!.slice(own.length),
          size: Size ?? 0,
          modifiedAt: LastModified ?? new Date(0),
        };
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
  }

  async checkout(folder: string, names: readonly string[]): Promise<Checkout | undefined> {
    const path = join(this.temporary, randomUUID());
    const release = () => rm(path, { recursive: true, force: true });
    let isComplete = true;
    try {
      await eachOf(new Set(names), AT_ONCE, async (name) => {
        const key = `${folder}/${name}`;
        const target = join(path, name);
        await mkdir(dirname(target), { recursive: true });
        if (IS_FIXED.test(key) && (await this.cache.copyTo(key, target))) return;
        const object = isComplete ? await this.read(key) : undefined;
        if (object) await pipeline(object.stream, createWriteStream(target));
        else isComplete = false;
      });
    } catch (error) {
      await release();
      throw error;
    }
    if (isComplete) return { path, release };
    await release();
    return undefined;
  }

  address(key: string): string {
    return key;
  }

  async cleanUp(): Promise<void> {
    for (const name of await readdir(this.temporary).catch(() => [])) {
      const path = join(this.temporary, name);
      const info = await stat(path).catch(() => undefined);
      if (info && info.mtimeMs < this.startedAt) await rm(path, { recursive: true, force: true });
    }
    await this.abandonUploads(Date.now() - ABANDONED_AFTER_MS);
  }

  /** Parts of an upload cost money although nobody can see them, until somebody gives them up. */
  async abandonUploads(startedBefore: number): Promise<number> {
    const { bucket: Bucket, prefix } = this.options;
    let position: { KeyMarker?: string; UploadIdMarker?: string } | undefined = {};
    let count = 0;
    while (position) {
      // MinIO finds nothing for the beginning of a key, so all of them are looked through.
      const page: ListMultipartUploadsCommandOutput = await this.client
        .send(new ListMultipartUploadsCommand({ Bucket, ...position }))
        .catch(failed);
      for (const { Key, UploadId, Initiated } of page.Uploads ?? []) {
        if (!Key?.startsWith(prefix) || (Initiated?.getTime() ?? 0) >= startedBefore) continue;
        await this.client
          .send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }))
          .catch(unlessMissing);
        count += 1;
      }
      position = page.IsTruncated
        ? { KeyMarker: page.NextKeyMarker, UploadIdMarker: page.NextUploadIdMarker }
        : undefined;
    }
    return count;
  }

  private place(key: string): { Bucket: string; Key: string } {
    assertKey(key);
    return { Bucket: this.options.bucket, Key: this.options.prefix + key };
  }

  /** Large content goes in parts, which are given up together when one of them fails. */
  private async upload(key: string, Body: Buffer | Readable): Promise<void> {
    const upload = new Upload({
      client: this.client,
      params: { ...this.place(key), Body },
      partSize: PART_BYTES,
      queueSize: 4,
    });
    await upload.done().catch(failed);
  }

  /** The service compares the digest with what arrived. Unlike newer checksums, all know this one. */
  private sendDigests(): void {
    this.client.middlewareStack.add(
      (next) => (args) => {
        const { method, headers, body } = args.request as {
          method: string;
          headers: Record<string, string>;
          body: unknown;
        };
        if (method === 'PUT' && body instanceof Uint8Array)
          headers['content-md5'] = createHash('md5').update(body).digest('base64');
        return next(args);
      },
      { step: 'build', name: 'sendDigests' },
    );
  }
}

/** Turns a connection that ends early into an error, instead of content that ends early. */
function complete(source: Readable, length: number): Readable {
  async function* counted() {
    let arrived = 0;
    try {
      for await (const chunk of source) {
        arrived += (chunk as Buffer).length;
        yield chunk as Buffer;
      }
    } catch (error) {
      failed(error);
    }
    if (arrived !== length) throw new StorageError('The S3 storage stopped in the middle of a file');
  }
  const stream = Readable.from(counted(), { objectMode: false, highWaterMark: 256 * 1024 });
  return stream.once('close', () => source.destroy());
}
