import { execFile, fork, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { constants, setPriority } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { DesignResults, SaveStep } from '../psd-designs/tasks.js';
import type {
  ComposedGroup,
  Converted,
  FoundOrigin,
  StoredFingerprint,
  WorkerReply,
  WorkerTask,
} from './worker.js';

/** A failure whose message is meant for the person who uploaded the file. */
export class ProcessingError extends Error {}
export type WorkerLimits = { memory: number; timeoutMs: number };
type Results = DesignResults & {
  convert: Converted;
  texts: null;
  group: ComposedGroup;
  origin: FoundOrigin;
  fingerprint: StoredFingerprint;
};
type ResultOf<T extends WorkerTask> = Results[T['type']];

const MEMORY_CHECK_MS = 500;
const PAGE = 4096;
const run = promisify(execFile);

/** Memory in use, with what WebAssembly and pictures take, which Node cannot limit by itself. */
async function memoryOf(pid: number): Promise<number> {
  if (process.platform === 'linux') {
    const pages = (await readFile(`/proc/${pid}/statm`, 'utf8')).split(' ')[1];
    return Number(pages) * PAGE;
  }
  const { stdout } = await run('ps', ['-o', 'rss=', '-p', String(pid)]);
  return Number(stdout) * 1024;
}

function startProcess(): ChildProcess {
  // The sources are run as they are during development and in tests.
  const isSource = import.meta.url.endsWith('.ts');
  const entry = new URL(isSource ? './worker.ts' : './worker.js', import.meta.url);
  const loader = () => pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
  const { PATH, HOME, TMPDIR } = process.env;
  return fork(fileURLToPath(entry), [], {
    execArgv: ['--max-old-space-size=1024', ...(isSource ? ['--import', loader()] : [])],
    // Files come from outside, so the process that reads them gets no passwords.
    env: { PATH, HOME, TMPDIR },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
}

/** Runs one task in a new process, which is stopped when it takes too much memory or time. */
export function runWorker<T extends WorkerTask>(
  task: T,
  { memory, timeoutMs }: WorkerLimits,
  signal?: AbortSignal,
  onStep?: (step: SaveStep) => void,
): Promise<ResultOf<T>> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('The server is stopping'));
    const child = startProcess();
    let output = '';
    let isChecking = false;
    let isFinished = false;
    const finish = (settle: () => void) => {
      if (isFinished) return;
      isFinished = true;
      clearInterval(watch);
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      child.kill('SIGKILL');
      settle();
    };
    const fail = (error: Error) => finish(() => reject(error));
    const abort = () => fail(new Error('The server is stopping'));
    const watch = setInterval(() => {
      if (isChecking || !child.pid) return;
      isChecking = true;
      memoryOf(child.pid)
        .then((used) => {
          if (used > memory)
            fail(new ProcessingError(`The file needs more than ${gigabytes(memory)} of memory`));
        })
        .catch(() => undefined)
        .finally(() => (isChecking = false));
    }, MEMORY_CHECK_MS);
    const timer = setTimeout(
      () => fail(new ProcessingError('Processing took too long and was stopped')),
      timeoutMs,
    );
    signal?.addEventListener('abort', abort);
    child.stderr?.on('data', (text: Buffer) => (output = (output + text).slice(-2000)));
    child.on('error', fail);
    child.on('exit', (code, stoppedBy) =>
      fail(
        new ProcessingError(
          'Processing stopped unexpectedly. The file may be damaged or need too much memory',
          { cause: `code ${code}, signal ${stoppedBy}: ${output}` },
        ),
      ),
    );
    child.on('message', (reply: WorkerReply<ResultOf<T>>) => {
      if ('step' in reply) onStep?.(reply.step);
      else if ('result' in reply) finish(() => resolve(reply.result));
      else if (reply.isExpected) fail(new ProcessingError(reply.error));
      else fail(new ProcessingError('The file could not be processed', { cause: reply.error }));
    });
    child.send(task);
    // Editing must stay smooth while files are processed.
    if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_LOW);
  });
}

const gigabytes = (bytes: number) => `${+(bytes / 1024 ** 3).toFixed(1)} GB`;
