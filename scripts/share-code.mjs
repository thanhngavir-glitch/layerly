import { mkdirSync, writeFileSync } from 'node:fs';
import { newCode, runningShare, sharePaths } from './share-lib.mjs';

/** Replaces the invite code. People who already have an account do not notice. */
const paths = sharePaths();
const code = newCode();
mkdirSync(paths.home, { recursive: true, mode: 0o700 });
writeFileSync(paths.code, code, { mode: 0o600 });
const id = runningShare(paths);
if (id) process.kill(id, 'SIGUSR2');
console.log(`New invite code: ${code}`);
console.log(id ? 'The old one stops working within a few seconds.' : 'It is used from the next start.');
