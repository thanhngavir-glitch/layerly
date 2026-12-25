import { loadEnv } from '../apps/server/env.mjs';
import { minioPaths, stopMinio } from './minio-lib.mjs';

loadEnv();
const isStopped = await stopMinio(minioPaths());
console.log(isStopped ? 'MinIO is stopped. Its files stay.' : 'MinIO was not running.');
