import { randomUUID } from 'node:crypto';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { loadEnv } from '../../env.mjs';
import type { S3Settings } from '../storage/s3.js';

loadEnv();
/** Only ever the one on this computer. The tests never see the settings of a real bucket. */
const { MINIO_ROOT_USER = '', MINIO_ROOT_PASSWORD = '', MINIO_PORT } = process.env;
const port = Number(MINIO_PORT || 9100);
export const MINIO_ADDRESS = `http://127.0.0.1:${port}`;
export const credentials = { accessKeyId: MINIO_ROOT_USER, secretAccessKey: MINIO_ROOT_PASSWORD };

export const hasMinio =
  MINIO_ROOT_USER !== '' &&
  (await fetch(`${MINIO_ADDRESS}/minio/health/live`).then(
    ({ ok }) => ok,
    () => false,
  ));
if (!hasMinio) {
  const message = 'MinIO is not running, so tests with S3 are left out. Start it with: pnpm minio';
  if (process.env.TEST_REQUIRES_MINIO) throw new Error(message);
  console.warn(message);
}

export type TestBucket = {
  settings: S3Settings;
  client: S3Client;
  keys(): Promise<string[]>;
  /** Uploads that were neither finished nor given up. */
  openUploads(): Promise<string[]>;
  remove(): Promise<void>;
};

/** An empty bucket for one suite. */
export async function openTestBucket(prefix = 'app/'): Promise<TestBucket> {
  const Bucket = `test-${randomUUID()}`;
  const settings = {
    endpoint: MINIO_ADDRESS,
    region: 'us-east-1',
    bucket: Bucket,
    prefix,
    credentials,
    forcePathStyle: true,
  };
  const client = new S3Client(settings);
  await client.send(new CreateBucketCommand({ Bucket }));
  const keys = async () => {
    const found: string[] = [];
    let ContinuationToken: string | undefined;
    do {
      const page = await client.send(new ListObjectsV2Command({ Bucket, ContinuationToken }));
      found.push(...(page.Contents ?? []).map(({ Key }) => Key!));
      ContinuationToken = page.NextContinuationToken;
    } while (ContinuationToken);
    return found;
  };
  return {
    settings,
    client,
    keys,
    openUploads: async () => {
      const { Uploads = [] } = await client.send(new ListMultipartUploadsCommand({ Bucket }));
      return Uploads.map(({ Key }) => Key!);
    },
    remove: async () => {
      const all = await keys();
      for (let at = 0; at < all.length; at += 50)
        await Promise.all(
          all
            .slice(at, at + 50)
            .map((Key) => client.send(new DeleteObjectCommand({ Bucket, Key }))),
        );
      await client.send(new DeleteBucketCommand({ Bucket }));
      client.destroy();
    },
  };
}

/** The same settings as the variables a server reads. */
export const variablesOf = ({ endpoint, bucket, prefix, ...settings }: S3Settings) => ({
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: endpoint!,
  S3_REGION: settings.region,
  S3_BUCKET: bucket,
  S3_PREFIX: prefix,
  S3_ACCESS_KEY_ID: settings.credentials!.accessKeyId,
  S3_SECRET_ACCESS_KEY: settings.credentials!.secretAccessKey,
  S3_FORCE_PATH_STYLE: String(settings.forcePathStyle),
});

type Weather = 'fine' | 'refusing' | 'silent' | 'failing' | 'slow' | 'cutting' | 'stalling';
const DELAY_MS = 400;
/** Enough for the headers of an answer and the beginning of a file. */
const CUT_AFTER_BYTES = 200_000;

/** The network between the server and the storage. What goes through it is not changed. */
export class Network {
  readonly address: Promise<string>;
  private readonly server: Server;
  private readonly sockets = new Set<Socket>();
  private weather: Weather = 'fine';

  constructor() {
    this.server = createServer((visitor) => this.carry(visitor));
    this.address = new Promise((resolve) => {
      this.server.listen(0, '127.0.0.1', () => {
        resolve(`http://127.0.0.1:${(this.server.address() as AddressInfo).port}`);
      });
    });
  }

  /** Connections that are open now notice the change as well. */
  become(weather: Weather): void {
    this.weather = weather;
    for (const socket of this.sockets) socket.destroy();
  }

  async close(): Promise<void> {
    this.become('refusing');
    await new Promise((resolve) => this.server.close(resolve));
  }

  private carry(visitor: Socket): void {
    const { weather } = this;
    this.sockets.add(visitor);
    visitor.on('error', () => undefined).on('close', () => this.sockets.delete(visitor));
    if (weather === 'refusing') return void visitor.destroy();
    if (weather === 'silent') return void visitor.resume();
    if (weather === 'failing') {
      const answer =
        'HTTP/1.1 500 Internal Server Error\r\ncontent-length: 0\r\nconnection: close\r\n\r\n';
      return void visitor.once('data', () => visitor.resume().end(answer));
    }
    const storage = connect(port, '127.0.0.1');
    storage.on('error', () => visitor.destroy()).on('close', () => visitor.destroy());
    visitor.on('close', () => storage.destroy());
    if (weather === 'slow') {
      visitor.on('data', (data) => setTimeout(() => storage.write(data), DELAY_MS));
      storage.pipe(visitor);
      return;
    }
    visitor.pipe(storage);
    if (weather === 'fine') return void storage.pipe(visitor);
    let passed = 0;
    storage.on('data', (data: Buffer) => {
      passed += data.length;
      if (passed <= CUT_AFTER_BYTES) visitor.write(data);
      else if (weather === 'cutting') visitor.destroy();
    });
  }
}
