import { Signal } from '@design-studio/editor-engine';
import { ApiError, errorMessage } from '../../app/api.js';
import type { StoredBlob, UploadOptions } from '../../app/blobs.js';
import type { LocalFile } from '../psd-sync/local-files.js';
import { formatBytes, type OnConflict, type PsdFile } from './library.js';

export type UploadStatus =
  | 'waiting'
  | 'uploading'
  /** The name is in use, and somebody has to say what to do. */
  | 'conflict'
  | 'done'
  | 'failed'
  | 'cancelled';
export type Upload = {
  id: number;
  file: File;
  /** Where it came from, when the browser keeps access to that. */
  handle?: LocalFile;
  folderId: string;
  status: UploadStatus;
  /** From 0 to 1. */
  progress: number;
  error?: string;
  onConflict?: OnConflict;
};

export type UploadServer = {
  store: (file: File, options: UploadOptions) => Promise<StoredBlob>;
  add: (
    folderId: string,
    file: { name: string; hash: string; onConflict?: OnConflict },
  ) => Promise<PsdFile>;
  /** Called for files that can be linked to where they came from. */
  added: (psd: PsdFile, handle: LocalFile, hash: string) => void;
  open: (folderId: string) => Promise<{ maxBytes: number; psds: { name: string }[] }>;
};

/** More would only make every one of them slower, and each needs memory for the whole file. */
const AT_ONCE = 2;
const isOver = ({ status }: Upload) =>
  status === 'done' || status === 'failed' || status === 'cancelled';
const sameName = (a: string, b: string) => a.normalize('NFC') === b.normalize('NFC');

/** Sends files to the library, a few at a time. It goes on while people look at other pages. */
export class Uploads extends Signal<readonly Upload[]> {
  private readonly running = new Map<number, AbortController>();
  private count = 0;

  constructor(private readonly server: UploadServer) {
    super([]);
  }

  get isActive(): boolean {
    return this.value.some((upload) => !isOver(upload));
  }

  add(files: Iterable<File | Pick<Upload, 'file' | 'handle'>>, folderId: string): void {
    const added = [...files].map(
      (file): Upload => ({
        id: (this.count += 1),
        ...(file instanceof File ? { file } : file),
        folderId,
        status: 'waiting',
        progress: 0,
      }),
    );
    this.publish([...this.value, ...added]);
    this.next();
  }

  /** `forAll` gives the same answer to everything else that is waiting for one. */
  resolve(id: number, answer: OnConflict | 'skip', forAll = false): void {
    for (const upload of this.value) {
      if (upload.status !== 'conflict' || (upload.id !== id && !forAll)) continue;
      if (answer === 'skip') this.change(upload.id, { status: 'cancelled' });
      else this.change(upload.id, { status: 'waiting', onConflict: answer });
    }
    this.next();
  }

  cancel(id: number): void {
    const upload = this.find(id);
    if (!upload || isOver(upload)) return;
    this.change(id, { status: 'cancelled' });
    this.running.get(id)?.abort();
    this.next();
  }

  cancelAll(): void {
    for (const { id } of this.value) this.cancel(id);
  }

  retry(id: number): void {
    const upload = this.find(id);
    // The one that was cancelled may still be stopping.
    if (!upload || !isOver(upload) || upload.status === 'done' || this.running.has(id)) return;
    this.change(id, { status: 'waiting', progress: 0, error: undefined });
    this.next();
  }

  /** Takes everything that is over off the list. */
  clear(): void {
    this.publish(this.value.filter((upload) => !isOver(upload)));
  }

  private find(id: number): Upload | undefined {
    return this.value.find((upload) => upload.id === id);
  }

  private change(id: number, change: Partial<Upload>): void {
    this.publish(
      this.value.map((upload) => (upload.id === id ? { ...upload, ...change } : upload)),
    );
  }

  private next(): void {
    for (const upload of this.value) {
      if (this.running.size >= AT_ONCE) return;
      if (upload.status === 'waiting' && !this.running.has(upload.id)) void this.run(upload);
    }
  }

  private async run({ id, file: picked, handle, folderId, onConflict }: Upload): Promise<void> {
    const abort = new AbortController();
    const { signal } = abort;
    this.running.set(id, abort);
    this.change(id, { status: 'uploading' });
    try {
      // It may have been saved again since it was picked.
      const file = handle ? await handle.getFile().catch(() => picked) : picked;
      const { maxBytes, psds } = await this.server.open(folderId);
      await checkFile(file, maxBytes);
      signal.throwIfAborted();
      // Asking first saves sending a large file that nobody wants to add in the end.
      if (!onConflict && psds.some(({ name }) => sameName(name, file.name)))
        return this.change(id, { status: 'conflict' });
      const onProgress = (progress: number) => !signal.aborted && this.change(id, { progress });
      const { hash } = await this.server.store(file, { signal, onProgress });
      signal.throwIfAborted();
      const psd = await this.server.add(folderId, { name: file.name, hash, onConflict });
      this.change(id, { status: 'done', progress: 1 });
      if (handle) this.server.added(psd, handle, hash);
    } catch (error) {
      if (signal.aborted) return;
      const isTaken = error instanceof ApiError && error.code === 'name_taken';
      if (isTaken) this.change(id, { status: 'conflict' });
      else this.change(id, { status: 'failed', error: reasonOf(error) });
    } finally {
      this.running.delete(id);
      this.next();
    }
  }
}

class UnusableFile extends Error {}

function reasonOf(error: unknown): string {
  return error instanceof UnusableFile ? error.message : errorMessage(error);
}

/** The server checks this as well, but only after everything was sent. */
async function checkFile(file: File, maxBytes: number): Promise<void> {
  if (file.size > maxBytes)
    throw new UnusableFile(`Files can have up to ${formatBytes(maxBytes)}.`);
  const start = await file
    .slice(0, 4)
    .text()
    .catch(() => {
      throw new UnusableFile('The file cannot be read. It may have been moved or changed.');
    });
  if (start !== '8BPS') throw new UnusableFile('Only PSD and PSB files can be added.');
}
