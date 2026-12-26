import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makePsd } from '@design-studio/psd-io/samples';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { WorkerTask } from '../modules/psd-library/worker.js';

let folder = '';
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'ds-worker-'));
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

/** The scripts that a worker reads for one task. Node writes them down when it is asked to. */
async function scriptsFor(task: WorkerTask): Promise<string[]> {
  const report = mkdtempSync(join(folder, 'report-'));
  const entry = fileURLToPath(new URL('../modules/psd-library/worker.ts', import.meta.url));
  const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
  vi.stubEnv('NODE_V8_COVERAGE', report);
  const child = fork(entry, [], {
    execArgv: ['--import', loader],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  child.send(task);
  await once(child, 'exit');
  return readdirSync(report).flatMap((name) => {
    const { result } = JSON.parse(readFileSync(join(report, name), 'utf8')) as {
      result: { url: string }[];
    };
    return result.map(({ url }) => url);
  });
}

const DESIGN_CODE = /psd-designs\/|loro-crdt|\/engine\/(psd-design|scene)\//;

it('reads the code for designs only for tasks that need it', async () => {
  const source = join(folder, 'a.psd');
  const layer = { name: 'a', left: 0, top: 0, right: 9, bottom: 9 };
  writeFileSync(source, makePsd(20, 20, [{ ...layer, paint: [1, 2, 3, 255] }]));
  const ordinary = await scriptsFor({ type: 'fingerprint', source });
  expect(ordinary.some((url) => url.endsWith('/psd-library/worker.ts'))).toBe(true);
  expect(ordinary.filter((url) => DESIGN_CODE.test(url))).toEqual([]);
  // There is no such design, but what would open it is read before that turns out.
  const design = await scriptsFor({ type: 'words' } as WorkerTask);
  expect(design.some((url) => DESIGN_CODE.test(url))).toBe(true);
}, 20_000);
