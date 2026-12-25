import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { loadEnv } from '../apps/server/env.mjs';
import { demoPaths, loadShareSettings, root, runningShare, sharePaths } from './share-lib.mjs';

/** Runs a command for the files of the demo, or with `--share` for the ones of the shared app. */
const args = process.argv.slice(2);
const isShare = args.includes('--share');
const paths = sharePaths();
if (isShare) {
  loadShareSettings(paths);
  process.env.DATA_DIR = paths.data;
} else {
  loadEnv();
  process.env.DATA_DIR ||= demoPaths().data;
}
const { status } = spawnSync(
  process.execPath,
  // From here on names of files are the ones the person sees.
  ['--import', import.meta.resolve('tsx'), join(root, 'apps/server/src/storage-admin.ts')].concat(
    args.filter((each) => each !== '--share'),
  ),
  { stdio: 'inherit' },
);
if (isShare && status === 0 && args[0] === 'migrate' && runningShare(paths))
  console.log(
    'The app is running, so new files may be missing. Before you change STORAGE_DRIVER, stop it and run this again.',
  );
process.exit(status ?? 1);
