import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { demoPaths, postgresTools, runningScript } from './share-lib.mjs';

/** Stops the demo and its database, also after the terminal was closed. */
const paths = demoPaths();
const isRunning = () => runningScript(paths.pid, 'scripts/demo.mjs');
const id = isRunning();
if (id) {
  process.kill(id, 'SIGTERM');
  for (let count = 0; count < 100 && isRunning(); count += 1)
    await new Promise((resolve) => setTimeout(resolve, 200));
}
spawnSync(join(postgresTools(), 'pg_ctl'), ['-D', paths.postgres, '-m', 'fast', '-w', 'stop']);
console.log('The demo is stopped.');
