import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import type { ByteRange, ObjectInfo, OpenedObject } from './types.js';

/**
 * Copies of objects on this computer, up to a total size. The ones nobody used for the longest
 * time go first. Losing a copy is never a problem, so nothing here can fail for the caller.
 */
export class DiskCache {
  /** Sizes, with the copy that was used last at the end. */
  private readonly sizes = new Map<string, number>();
  private total = 0;
  private loading?: Promise<void>;

  constructor(
    private readonly directory: string,
    private readonly maxBytes: number,
  ) {}

  async open(key: string, range?: ByteRange): Promise<OpenedObject | undefined> {
    if (!(await this.has(key))) return undefined;
    const file = await open(this.pathOf(key), 'r').catch(() => undefined);
    if (!file) return this.forget(key);
    const { size } = await file.stat();
    this.touch(key);
    return { size, stream: file.createReadStream(range) };
  }

  async head(key: string): Promise<ObjectInfo | undefined> {
    if (!(await this.has(key))) return undefined;
    const info = await stat(this.pathOf(key)).catch(() => undefined);
    return info ? { size: info.size, modifiedAt: info.mtime } : this.forget(key);
  }

  /** Copies an object to `target`, which takes no time where the disk can share the content. */
  async copyTo(key: string, target: string): Promise<boolean> {
    if (!(await this.has(key))) return false;
    this.touch(key);
    return copyFile(this.pathOf(key), target, constants.COPYFILE_FICLONE).then(
      () => true,
      () => false,
    );
  }

  /** Takes over a file with the content of an object. */
  async adopt(key: string, file: string): Promise<void> {
    await this.load();
    try {
      const { size } = await stat(file);
      if (size > this.maxBytes || size === 0) return await rm(file, { force: true });
      await mkdir(dirname(this.pathOf(key)), { recursive: true });
      await rename(file, this.pathOf(key));
      this.forget(key);
      this.sizes.set(key, size);
      this.total += size;
      await this.makeRoom();
    } catch {
      await rm(file, { force: true }).catch(() => undefined);
    }
  }

  /** Passes the content on and keeps a copy once all of it has arrived. */
  fill(key: string, size: number, source: Readable): Readable {
    if (size > this.maxBytes) return source;
    const copy = Readable.from(this.copying(key, size, source), {
      objectMode: false,
      highWaterMark: 256 * 1024,
    });
    return copy.once('close', () => source.destroy());
  }

  private async *copying(key: string, size: number, source: Readable): AsyncIterable<Buffer> {
    const draft = join(this.directory, `${randomUUID()}.tmp`);
    await mkdir(this.directory, { recursive: true }).catch(() => undefined);
    let file = await open(draft, 'w').catch(() => undefined);
    let written = 0;
    try {
      for await (const chunk of source) {
        // A full disk is no reason to stop answering.
        await file?.writeFile(chunk).catch(async () => {
          await file?.close().catch(() => undefined);
          file = undefined;
        });
        written += chunk.length;
        yield chunk;
      }
      await file?.close();
      if (file && written === size) await this.adopt(key, draft);
    } finally {
      await file?.close().catch(() => undefined);
      await rm(draft, { force: true }).catch(() => undefined);
    }
  }

  /** Also removes a copy that another process made. */
  async remove(key: string): Promise<void> {
    await this.load();
    this.forget(key);
    await rm(this.pathOf(key), { force: true }).catch(() => undefined);
  }

  async removeFolder(folder: string): Promise<void> {
    await this.load();
    for (const key of [...this.sizes.keys()]) if (key.startsWith(`${folder}/`)) this.forget(key);
    await rm(this.pathOf(folder), { recursive: true, force: true }).catch(() => undefined);
  }

  private async has(key: string): Promise<boolean> {
    await this.load();
    return this.sizes.has(key);
  }

  private touch(key: string): void {
    const size = this.sizes.get(key);
    if (size === undefined) return;
    this.sizes.delete(key);
    this.sizes.set(key, size);
    // Tells the next start of the server which copies are in use.
    const now = new Date();
    utimes(this.pathOf(key), now, now).catch(() => undefined);
  }

  private forget(key: string): undefined {
    this.total -= this.sizes.get(key) ?? 0;
    this.sizes.delete(key);
  }

  private async makeRoom(): Promise<void> {
    for (const key of this.sizes.keys()) {
      if (this.total <= this.maxBytes) return;
      this.forget(key);
      await rm(this.pathOf(key), { force: true });
    }
  }

  private load(): Promise<void> {
    return (this.loading ??= this.findCopies().catch(() => undefined));
  }

  private async findCopies(): Promise<void> {
    const options = { recursive: true, withFileTypes: true } as const;
    const found: { key: string; size: number; usedAt: number }[] = [];
    for (const entry of await readdir(this.directory, options).catch(() => [])) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      const info = await stat(path).catch(() => undefined);
      if (!info) continue;
      // Empty ones are what a loss of power leaves behind.
      if (entry.name.endsWith('.tmp') || info.size === 0) await rm(path, { force: true });
      else
        found.push({
          key: relative(this.directory, path).split(sep).join('/'),
          size: info.size,
          usedAt: info.mtimeMs,
        });
    }
    for (const { key, size } of found.sort((a, b) => a.usedAt - b.usedAt)) {
      this.sizes.set(key, size);
      this.total += size;
    }
    await this.makeRoom();
  }

  private pathOf(key: string): string {
    return join(this.directory, key);
  }
}
