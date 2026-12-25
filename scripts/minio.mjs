import { envFile, loadEnv } from '../apps/server/env.mjs';
import { minioPaths, startMinio } from './minio-lib.mjs';

/** Runs MinIO in the background, so that the app and the tests can use it like S3. */
try {
  loadEnv();
  const paths = minioPaths();
  const bucket = await startMinio(paths);
  console.log(
    [
      `MinIO is ready on 127.0.0.1:${paths.port}, its web page on http://127.0.0.1:${paths.consolePort}`,
      `The keys are in ${envFile()}, and work on this computer only.`,
      bucket
        ? 'Run the demo with it: STORAGE_DRIVER=s3 pnpm demo'
        : 'The S3 settings there belong to another storage and were left as they are.',
      'Stop it with: pnpm minio:stop',
    ].join('\n'),
  );
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
