import { makePsd } from '@design-studio/psd-io/samples';
import { ApiError } from '../../app/api.js';
import type { PsdFile } from '../psd-library/library.js';
import type { FolderLink, LibraryState, Link, LinkStore, Match, SyncServer } from './link.js';
import { sha256, type LocalFile, type LocalFolder } from './local-files.js';

const problem = (name: string) => Object.assign(new Error(name), { name });
let seed = 0;
/** A small document that differs from all others. */
export function newPsd(size = 8): Uint8Array<ArrayBuffer> {
  seed += 1;
  const paint = [seed % 256, seed >> 8, 9, 255] as const;
  const layer = { id: 1, name: 'Only', left: 0, top: 0, right: size, bottom: size, paint };
  return new Uint8Array(makePsd(size, size, [layer], { composite: paint }));
}

/** Time that only passes when somebody waits. What happens meanwhile can be planned. */
export class TestClock {
  time = 1_000_000;
  private plans: { at: number; run: () => void }[] = [];

  now = () => this.time;
  after(ms: number, run: () => void): void {
    this.plans.push({ at: this.time + ms, run });
  }
  wait = async (ms: number) => {
    const end = this.time + ms;
    for (;;) {
      const next = this.plans.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.plans = this.plans.filter((plan) => plan !== next);
      this.time = Math.max(this.time, next.at);
      next.run();
    }
    this.time = end;
  };
}

/** A file at one place on a disk, as the browser gives access to it: by its place, not its content. */
export class TestFile implements LocalFile {
  readonly kind = 'file';
  permission: Record<'read' | 'readwrite', PermissionState> = {
    read: 'granted',
    readwrite: 'granted',
  };
  /** Makes the next write end in the middle. */
  failNextWrite?: 'write' | 'close' | 'crash';
  /** Called when a new version is ready to take the place of the file. */
  beforeClose?: () => void;
  writes = 0;
  reads = 0;
  private content?: { bytes: Uint8Array<ArrayBuffer>; modified: number };

  constructor(
    readonly name: string,
    private readonly clock: TestClock,
    bytes?: Uint8Array<ArrayBuffer>,
  ) {
    if (bytes) this.put(bytes);
    // It was there for a while.
    clock.time += 60_000;
  }

  get bytes() {
    return this.content?.bytes;
  }
  put(bytes: Uint8Array<ArrayBuffer>): void {
    this.content = { bytes, modified: this.clock.time };
  }
  remove(): void {
    this.content = undefined;
  }

  queryPermission = async ({ mode }: { mode: 'read' | 'readwrite' }) => this.permission[mode];
  requestPermission = this.queryPermission;
  isSameEntry = async (other: LocalFile): Promise<boolean> => other === this;

  async getFile(): Promise<File> {
    if (this.permission.read !== 'granted') throw problem('NotAllowedError');
    const { content } = this;
    if (!content) throw problem('NotFoundError');
    const file = new File([content.bytes], this.name, { lastModified: content.modified });
    const read = file.arrayBuffer.bind(file);
    file.arrayBuffer = async () => {
      // A file that changes after it was opened cannot be read any more.
      if (this.content !== content) throw problem('NotReadableError');
      this.reads += 1;
      return read();
    };
    return file;
  }

  async createWritable() {
    if (this.permission.readwrite !== 'granted') throw problem('NotAllowedError');
    const fails = this.failNextWrite;
    this.failNextWrite = undefined;
    let draft = new Uint8Array(0);
    return {
      write: async (content: Blob) => {
        if (fails === 'write') throw problem('QuotaExceededError');
        draft = new Uint8Array(await content.arrayBuffer());
        this.beforeClose?.();
        // The page is gone, so nothing after this happens either.
        if (fails === 'crash') await new Promise(() => undefined);
      },
      close: async () => {
        if (fails === 'close') throw problem('InvalidStateError');
        this.put(draft);
        this.writes += 1;
      },
      abort: async () => undefined,
    };
  }
}

export class TestFolder implements LocalFolder {
  readonly kind = 'directory';
  permission: PermissionState = 'granted';

  constructor(
    readonly name: string,
    private readonly clock: TestClock,
    readonly entries: (LocalFile | LocalFolder)[] = [],
  ) {}

  queryPermission = async () => this.permission;
  requestPermission = async (): Promise<PermissionState> => (this.permission = 'granted');
  async *values() {
    yield* this.entries;
  }
  private async open<T extends LocalFile | LocalFolder>(
    name: string,
    kind: T['kind'],
    make: (() => T) | undefined,
  ): Promise<T> {
    const found = this.entries.find((entry) => entry.name === name && entry.kind === kind);
    if (found) return found as T;
    if (!make) throw problem('NotFoundError');
    const made = make();
    this.entries.push(made);
    return made;
  }
  getFileHandle = (name: string, { create } = { create: false }) =>
    this.open<LocalFile>(
      name,
      'file',
      create ? () => new TestFile(name, this.clock, new Uint8Array(0)) : undefined,
    );
  getDirectoryHandle = (name: string, { create } = { create: false }) =>
    this.open<LocalFolder>(
      name,
      'directory',
      create ? () => new TestFolder(name, this.clock) : undefined,
    );
  removeEntry = async (name: string) => {
    const at = this.entries.findIndex((entry) => entry.name === name);
    if (at >= 0) this.entries.splice(at, 1);
  };
}

export class TestStore implements LinkStore {
  private readonly all = new Map<string, Link>();
  private readonly roots = new Map<string, FolderLink>();
  links = async () => [...this.all.values()];
  link = async (id: string) => this.all.get(id);
  putLink = async (link: Link) => void this.all.set(link.id, link);
  removeLink = async (id: string) => void this.all.delete(id);
  folders = async () => [...this.roots.values()];
  putFolder = async (folder: FolderLink) => void this.roots.set(folder.id, folder);
  removeFolder = async (id: string) => void this.roots.delete(id);
  private work?: LocalFolder;
  workFolder = async () => this.work;
  putWorkFolder = async (folder: LocalFolder) => void (this.work = folder);
}

type TestVersion = { id: string; number: number; hash: string; isConflict: boolean };

/**
 * The part of the library that matters here, with one file. Whether a save was made from an older
 * version is decided by the test, because the server has tests of its own for that.
 */
export class TestLibrary implements SyncServer {
  readonly blobs = new Map<string, Uint8Array<ArrayBuffer>>();
  readonly versions: TestVersion[] = [];
  /** What was in versions that are deleted. */
  readonly past = new Set<string>();
  private count = 0;
  readonly saves: { hash: string; base: string; older: string[] }[] = [];
  isOnline = true;
  /** Whether the role of the person lets them change it. */
  isWritable = true;
  /** What people asked for. */
  readonly asked: string[] = [];
  isDeleted = false;
  comesFromOlder = false;
  loseNextAnswer = false;
  forgetNextContent = false;
  head = '';
  status: PsdFile['status'] = 'ready';

  async put(bytes: Uint8Array<ArrayBuffer>, isConflict = false): Promise<TestVersion> {
    const hash = await sha256(bytes);
    this.blobs.set(hash, bytes);
    const number = (this.count += 1);
    const version = { id: `version-${number}`, number, hash, isConflict };
    this.versions.push(version);
    if (!isConflict) this.head = hash;
    return version;
  }

  /** Somebody picked another version some days ago. */
  delete(hash: string): void {
    const at = this.versions.findIndex((version) => version.hash === hash);
    this.versions.splice(at, 1);
    this.blobs.delete(hash);
    this.past.add(hash);
  }

  private knows(hash: string | null): boolean {
    return (
      hash !== null &&
      (this.past.has(hash) || this.versions.some((version) => version.hash === hash))
    );
  }

  private connect(request: string, isWrite = true): void {
    this.asked.push(request);
    if (!this.isOnline) throw new ApiError(0, 'network', 'offline');
    if (isWrite && !this.isWritable) throw new ApiError(403, 'cannot_write_library', 'refused');
  }
  private newest(hash: string): TestVersion {
    return this.versions.filter((version) => version.hash === hash).at(-1)!;
  }
  /** Changes when somebody moves the file. */
  projectId = 'project';
  psd(): PsdFile {
    const version = this.newest(this.head).number;
    return {
      ...{ id: 'psd', projectId: this.projectId, name: 'a.psd', hash: this.head, version },
      ...{ size: this.blobs.get(this.head)!.length, status: this.status, error: null },
      ...{ width: 8, height: 8, layerCount: 1, groupCount: 0, createdAt: '', role: 'editor' },
      ...{ uploader: null, editors: [], openComments: 0, effectCount: 0, isChangedForTask: false },
    };
  }

  async follow(links: { id: string; hash: string | null }[]): Promise<LibraryState[]> {
    this.connect('follow');
    if (this.isDeleted) return [];
    const psd = this.psd();
    return links.map(({ id, hash }) => ({
      ...{ id, folder: 'Folder', psd },
      versionId: this.newest(psd.hash).id,
      isKnown: this.knows(hash),
    }));
  }
  async unfollow() {}
  async match(files: { name: string; hash: string }[]): Promise<Match[][]> {
    this.connect('match', false);
    const place = { psdId: 'psd', projectId: 'project', folder: 'Folder', name: 'a.psd' };
    return files.map(({ name, hash }) => {
      const isKnown = this.knows(hash);
      return isKnown || name === place.name ? [{ ...place, isKnown }] : [];
    });
  }
  readonly added: { projectId: string; name: string; hash: string }[] = [];
  async add(projectId: string, file: { name: string; hash: string }): Promise<PsdFile> {
    this.connect('add');
    this.added.push({ projectId, ...file });
    return { ...this.psd(), id: `added-${file.name}`, projectId, ...file };
  }
  async fetchVersion(_: string, versionId: string): Promise<Blob> {
    this.connect('fetchVersion', false);
    const { hash } = this.versions.find(({ id }) => id === versionId)!;
    return new Blob([this.blobs.get(hash)!]);
  }
  async store(content: Blob): Promise<void> {
    this.connect('store');
    const bytes = new Uint8Array(await content.arrayBuffer());
    if (!this.forgetNextContent) this.blobs.set(await sha256(bytes), bytes);
    this.forgetNextContent = false;
  }
  async save(_: string, file: { hash: string; base: string; older: string[] }) {
    this.connect('save');
    this.saves.push(file);
    const bytes = this.blobs.get(file.hash);
    if (!bytes) throw new ApiError(400, 'no_content', 'Upload the file first.');
    const isConflict = file.base !== this.head || (file.older.length > 0 && this.comesFromOlder);
    const known = this.versions.find(({ hash }) => hash === file.hash);
    const version = known ?? (await this.put(bytes, isConflict));
    if (this.loseNextAnswer) {
      this.loseNextAnswer = false;
      throw new ApiError(0, 'network', 'offline');
    }
    return { version, psd: this.psd() };
  }
  async restore(_: string, versionId: string, base: string): Promise<PsdFile> {
    this.connect('restore');
    const version = this.versions.find(({ id }) => id === versionId);
    if (!version) throw new ApiError(404, 'not_found', 'not found');
    if (base !== this.head) throw new ApiError(409, 'changed', 'changed');
    await this.put(this.blobs.get(version.hash)!);
    return this.psd();
  }
}
