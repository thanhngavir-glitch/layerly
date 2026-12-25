import {
  backUp,
  loadShareSettings,
  postgresTools,
  runningShare,
  sharePaths,
  sharePorts,
} from './share-lib.mjs';

/** Saves everything that was made in the shared app, which keeps running meanwhile. */
const paths = sharePaths();
if (!runningShare(paths)) {
  console.error('It has to run for a backup. Start it with: pnpm share');
  process.exit(1);
}
loadShareSettings(paths);
console.log(`Backup: ${backUp(paths, sharePorts(), postgresTools())}`);
