import { join } from 'node:path';
import type { ServerConfig } from '../config.js';
import { LocalStorage } from './local.js';
import { S3Storage } from './s3.js';
import type { ObjectStorage } from './types.js';

export { LocalStorage, S3Storage };
export { sendObject } from './send-object.js';
export {
  collect,
  eachOf,
  readAll,
  StorageError,
  type Checkout,
  type ObjectStorage,
} from './types.js';

export function openStorage(config: Pick<ServerConfig, 'DATA_DIR' | 's3' | 'S3_CACHE_MB'>): ObjectStorage {
  if (!config.s3) return new LocalStorage(config.DATA_DIR);
  return new S3Storage({
    ...config.s3,
    workDir: join(config.DATA_DIR, 'derived'),
    cacheBytes: config.S3_CACHE_MB * 1024 * 1024,
  });
}
