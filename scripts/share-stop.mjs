import { postgresTools, runningShare, sharePaths, stopPostgres } from './share-lib.mjs';

/** Stops the shared app and its database, also after the terminal was closed. */
const paths = sharePaths();
const id = runningShare(paths);
if (id) {
  process.kill(id, 'SIGTERM');
  for (let count = 0; count < 100 && runningShare(paths); count += 1)
    await new Promise((resolve) => setTimeout(resolve, 200));
}
stopPostgres(paths, postgresTools());
console.log(id ? 'Stopped. Everything is kept for the next time.' : 'It was not running.');
