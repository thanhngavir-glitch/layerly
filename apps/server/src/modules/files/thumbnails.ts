import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Pictures the editor makes for the file list. They can be made again, so they live
 * in the folder that backups skip. Callers pass ids of files that exist.
 */
export class ThumbnailStore {
  private readonly directory: string;

  constructor(dataDir: string) {
    this.directory = join(dataDir, 'derived', 'thumbnails');
  }

  static isPng(content: unknown): content is Buffer {
    return Buffer.isBuffer(content) && content.subarray(0, 8).equals(PNG_SIGNATURE);
  }

  async save(fileId: string, png: Buffer): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    // Two people may save at once, and a reader must never see half a picture.
    const draft = this.path(`${fileId}.${crypto.randomUUID()}`);
    await writeFile(draft, png);
    await rename(draft, this.path(fileId));
  }

  async read(fileId: string): Promise<Buffer | undefined> {
    return readFile(this.path(fileId)).catch(() => undefined);
  }

  /** When the picture was made, in milliseconds. */
  async savedAt(fileId: string): Promise<number | undefined> {
    const info = await stat(this.path(fileId)).catch(() => undefined);
    return info && Math.round(info.mtimeMs);
  }

  async remove(fileId: string): Promise<void> {
    await rm(this.path(fileId), { force: true });
  }

  private path(name: string): string {
    return join(this.directory, `${name}.png`);
  }
}
