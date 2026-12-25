import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import {
  assertKey,
  StorageError,
  type ByteRange,
  type Checkout,
  type Content,
  type ListedObject,
  type ObjectInfo,
  type ObjectStorage,
  type OpenedObject,
} from './types.js';

const isMissing = (error: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

function failed(error: unknown): never {
  if (error instanceof StorageError) throw error;
  const { code, message } = error as NodeJS.ErrnoException;
  throw new StorageError(`The data folder cannot be used (${code ?? message})`);
}
const unlessMissing = (error: unknown): undefined => (isMissing(error) ? undefined : failed(error));

/** Keeps objects as files in the data folder, each one under its key. */
export class LocalStorage implements ObjectStorage {
  readonly driver = 'local';

  constructor(private readonly root: string) {}

  async check(): Promise<void> {
    await mkdir(this.root, { recursive: true }).catch(failed);
  }

  async write(key: string, content: Content): Promise<void> {
    const target = this.pathOf(key);
    await mkdir(dirname(target), { recursive: true }).catch(failed);
    const draft = `${target}.${randomUUID()}.tmp`;
    const file = await open(draft, 'w').catch(failed);
    try {
      if (content instanceof Uint8Array) await file.writeFile(content).catch(failed);
      else for await (const chunk of content) await file.writeFile(chunk).catch(failed);
      await file.sync();
      await file.close();
      await rename(draft, target).catch(failed);
    } finally {
      await file.close().catch(() => undefined);
      await rm(draft, { force: true });
    }
  }

  /** Moving a file inside one volume is instant. */
  async adopt(key: string, file: string): Promise<void> {
    const target = this.pathOf(key);
    await mkdir(dirname(target), { recursive: true }).catch(failed);
    await rename(file, target).catch(failed);
  }

  async read(key: string, range?: ByteRange): Promise<OpenedObject | undefined> {
    const file = await open(this.pathOf(key), 'r').catch(unlessMissing);
    if (!file) return undefined;
    const { size } = await file.stat();
    return { size, stream: file.createReadStream(range) };
  }

  async head(key: string): Promise<ObjectInfo | undefined> {
    const info = await stat(this.pathOf(key)).catch(unlessMissing);
    return info && { size: info.size, modifiedAt: info.mtime };
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true }).catch(failed);
  }

  async removeFolder(folder: string): Promise<void> {
    await rm(this.pathOf(folder), { recursive: true, force: true }).catch(failed);
  }

  async *list(prefix: string): AsyncIterable<ListedObject> {
    const folder = join(this.root, prefix.slice(0, prefix.lastIndexOf('/') + 1));
    const options = { recursive: true, withFileTypes: true } as const;
    for (const entry of (await readdir(folder, options).catch(unlessMissing)) ?? []) {
      const path = join(entry.parentPath, entry.name);
      const key = relative(this.root, path).split(sep).join('/');
      if (!entry.isFile() || !key.startsWith(prefix) || /\.tmp(\/|$)/.test(key)) continue;
      const info = await stat(path).catch(unlessMissing);
      if (info) yield { key, size: info.size, modifiedAt: info.mtime };
    }
  }

  /** They are files already. */
  async checkout(folder: string, names: readonly string[]): Promise<Checkout | undefined> {
    for (const name of names) if (!(await this.head(`${folder}/${name}`))) return undefined;
    return { path: this.pathOf(folder), release: async () => undefined };
  }

  address(key: string): string {
    return this.pathOf(key);
  }

  async cleanUp(): Promise<void> {
    // Drafts are removed by whoever makes them.
  }

  private pathOf(key: string): string {
    assertKey(key);
    return join(this.root, key);
  }
}
