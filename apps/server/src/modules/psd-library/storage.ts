import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { MANIFEST_VERSION } from '@design-studio/psd-io';

/** With its version, so that one from before an upgrade counts as missing. */
export const MANIFEST_FILE = `manifest-${MANIFEST_VERSION}.json`;

/**
 * Where the files of the library are. Originals belong to the blob store and are backed up.
 * Everything in `derived` can be made from them again.
 */
export class PsdStorage {
  private readonly blobs: string;
  private readonly derived: string;

  constructor(dataDir: string) {
    this.blobs = join(dataDir, 'blobs');
    this.derived = join(dataDir, 'derived', 'psd');
  }

  original(hash: string): string {
    return join(this.blobs, hash);
  }

  /** The folder with everything that was made from one original. */
  folder(hash: string): string {
    return join(this.derived, hash);
  }

  manifest(hash: string): string {
    return join(this.folder(hash), MANIFEST_FILE);
  }

  preview(hash: string, size: 'preview' | 'thumbnail'): string {
    return join(this.folder(hash), `${size}.webp`);
  }

  picture(hash: string, picture: string): string {
    return join(this.folder(hash), 'pictures', `${picture}.png`);
  }

  group(hash: string, nodeId: number): string {
    return join(this.folder(hash), 'groups', `${nodeId}.png`);
  }

  /** A folder to work in, on the same volume, so that a finished one appears all at once. */
  async startDraft(hash: string): Promise<string> {
    const draft = join(this.derived, `${hash}.${crypto.randomUUID()}.tmp`);
    await mkdir(join(draft, 'pictures'), { recursive: true });
    return draft;
  }

  /**
   * The same content may have been added before, and somebody may be looking at it right now. Then
   * the files are renewed one by one, and nothing is missing at any time.
   */
  async finishDraft(draft: string, hash: string): Promise<void> {
    const folder = this.folder(hash);
    if (!(await exists(this.manifest(hash)))) {
      await rm(folder, { recursive: true, force: true });
      await rename(draft, folder);
      return;
    }
    await mkdir(join(folder, 'pictures'), { recursive: true });
    const names = await readdir(draft, { recursive: true, withFileTypes: true });
    for (const file of names.filter((entry) => entry.isFile())) {
      const from = join(file.parentPath, file.name);
      await rename(from, join(folder, relative(draft, from)));
    }
    await this.removeDraft(draft);
  }

  async removeDraft(draft: string): Promise<void> {
    await rm(draft, { recursive: true, force: true });
  }

  /** Drafts of a server that was stopped in the middle of them. */
  async removeOldDrafts(): Promise<void> {
    for (const name of await readdir(this.derived).catch(() => []))
      if (name.endsWith('.tmp')) await this.removeDraft(join(this.derived, name));
  }

  async removeAllDerived(): Promise<void> {
    await rm(this.derived, { recursive: true, force: true });
  }

  /** For files nobody has any more. */
  async removeEverything(hash: string): Promise<void> {
    await rm(this.folder(hash), { recursive: true, force: true });
    await rm(this.original(hash), { force: true });
  }
}

export async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}
