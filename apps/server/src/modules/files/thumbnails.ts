import { readAll, StorageError, type ObjectStorage } from '../../storage/index.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FOLDER = 'derived/thumbnails/';

/**
 * Pictures the editor makes for the file list. They can be made again, so they live
 * in the folder that backups skip. Callers pass ids of files that exist.
 */
export class ThumbnailStore {
  /** When each picture was made. Asking the storage for every file in a list would take long. */
  private readonly times = new Map<string, number>();
  private loading?: Promise<void>;

  constructor(private readonly storage: ObjectStorage) {}

  static isPng(content: unknown): content is Buffer {
    return Buffer.isBuffer(content) && content.subarray(0, 8).equals(PNG_SIGNATURE);
  }

  async save(fileId: string, png: Buffer): Promise<void> {
    await this.storage.write(keyOf(fileId), png);
    this.times.set(fileId, Date.now());
  }

  async read(fileId: string): Promise<Buffer | undefined> {
    return readAll(this.storage, keyOf(fileId));
  }

  /** When the picture was made, in milliseconds. A list without pictures is better than none. */
  async savedAt(fileId: string): Promise<number | undefined> {
    this.loading ??= this.load().catch((error: unknown) => {
      this.loading = undefined;
      if (!(error instanceof StorageError)) throw error;
    });
    await this.loading;
    return this.times.get(fileId);
  }

  async remove(fileId: string): Promise<void> {
    this.times.delete(fileId);
    await this.storage.remove(keyOf(fileId));
  }

  private async load(): Promise<void> {
    for await (const { key, modifiedAt } of this.storage.list(FOLDER)) {
      const fileId = key.slice(FOLDER.length, -'.png'.length);
      // What was saved in the meantime is newer.
      if (!this.times.has(fileId)) this.times.set(fileId, Math.round(modifiedAt.getTime()));
    }
  }
}

const keyOf = (fileId: string) => `${FOLDER}${fileId}.png`;
