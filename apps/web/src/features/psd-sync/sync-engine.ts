import { Signal } from '@design-studio/editor-engine';
import { ApiError } from '../../app/api.js';
import type { PsdFile } from '../psd-library/library.js';
import type {
  FolderLink,
  LibraryState,
  Link,
  LinkState,
  LinkStore,
  Match,
  SyncServer,
} from './link.js';
import { LinkSync, type SyncEvent } from './link-sync.js';
import {
  EMPTY,
  findFiles,
  isSame,
  isUnchanged,
  LocalTrouble,
  readContent,
  safeName,
  type LocalFile,
  type LocalFolder,
  type Timing,
} from './local-files.js';

/** What the tabs of the app tell each other. */
export type SyncMessage =
  | { type: 'links' }
  | { type: 'state'; id: string; state: LinkState }
  | { type: 'event'; event: { kind: SyncEvent['kind']; linkId: string; psd: PsdFile } }
  /** A new tab wants to know the states. */
  | { type: 'hello' };
export type SyncEngineOptions = {
  store: LinkStore;
  server: SyncServer;
  timing: Timing;
  lock<T>(name: string, work: () => Promise<T>): Promise<T>;
  /** Whether the person may change the library right now. */
  isAllowed(): boolean;
  /** Tells the other tabs. What they say comes in through `hear`. */
  tell(message: SyncMessage): void;
  onEvent(event: { kind: SyncEvent['kind']; linkId: string; psd: PsdFile }): void;
};
export type NewLink = Pick<Link, 'handle' | 'place' | 'receives' | 'synced' | 'root' | 'folderId'>;

const AT_ONCE = 2;
const FIRST_RETRY_MS = 5000;
const LONGEST_RETRY_MS = 30_000;
const canRetry = (state: LinkState) =>
  state.kind === 'failed' ||
  state.kind === 'changed' ||
  state.kind === 'paused' ||
  (state.kind === 'disconnected' && state.reason === 'offline');

/** All files on this computer that follow the library. One tab watches them, any tab may act. */
export class SyncEngine {
  readonly links = new Signal<readonly Link[]>([]);
  readonly folders = new Signal<readonly FolderLink[]>([]);
  readonly states = new Signal<ReadonlyMap<string, LinkState>>(new Map());
  private readonly sync: LinkSync;
  private readonly retries = new Map<string, { at: number; pause: number }>();
  private readonly running = new Set<string>();
  /** Something happened to them while they were being compared. */
  private readonly again = new Set<string>();
  /**
   * Files of linked folders that cannot be linked as they are, for example copies of a linked
   * one. They are large, so they are read again only after a change.
   */
  private readonly skipped = new Map<string, File>();

  constructor(private readonly options: SyncEngineOptions) {
    const { store, server, timing, lock, isAllowed } = options;
    this.sync = new LinkSync({
      ...{ store, server, timing, isAllowed },
      lock: (id, work) => lock(`link ${id}`, work),
      onState: (id, state) => this.settle(id, state),
      onEvent: ({ kind, link, psd }) => {
        const event = { kind, linkId: link.id, psd };
        options.tell({ type: 'event', event });
        options.onEvent(event);
      },
    });
  }

  // ---- Tabs

  async load(): Promise<void> {
    await this.reload();
    this.options.tell({ type: 'hello' });
  }

  hear(message: SyncMessage): void {
    if (message.type === 'links') void this.reload();
    else if (message.type === 'state') this.showState(message.id, message.state);
    else if (message.type === 'event') this.options.onEvent(message.event);
    else
      for (const [id, state] of this.states.value) this.options.tell({ type: 'state', id, state });
  }

  private async reload(): Promise<void> {
    const { store } = this.options;
    const [links, folders] = await Promise.all([store.links(), store.folders()]);
    this.links.publish(links.sort((a, b) => a.name.localeCompare(b.name)));
    this.folders.publish(folders);
  }

  private async changed(): Promise<void> {
    await this.reload();
    this.options.tell({ type: 'links' });
  }

  private settle(id: string, state: LinkState): void {
    this.showState(id, state);
    this.options.tell({ type: 'state', id, state });
  }

  private showState(id: string, state: LinkState): void {
    this.states.publish(new Map(this.states.value).set(id, state));
  }

  linkOf(psdId: string): Link | undefined {
    return this.links.value.find((link) => link.psdId === psdId);
  }

  // ---- Watching, in one tab

  /** Looks for changes on this computer. It asks the library only when there are any. */
  async lookAround(): Promise<void> {
    const links = await this.options.store.links();
    const changed: Link[] = [];
    for (const link of links) if (await this.hasNews(link)) changed.push(link);
    await this.runAll(changed.map(({ id }) => id));
  }

  /** Looks for changes on both sides, for all files or those of some folders of the library. */
  async check(...projectIds: string[]): Promise<void> {
    const { store, server } = this.options;
    const all = await store.links();
    const links =
      projectIds.length === 0 ? all : all.filter((link) => projectIds.includes(link.projectId));
    if (links.length === 0) return;
    if (!this.options.isAllowed())
      return links.forEach(({ id }) => this.settle(id, { kind: 'paused' }));
    const asked = links.map(({ id, psdId, synced: hash }) => ({ id, psdId, hash }));
    // Without the library each of them finds out by itself that it is not connected.
    const answer = await server.follow(asked).catch(() => []);
    const waiting: string[] = [];
    for (const link of links) {
      const library = answer.find(({ id }) => id === link.id);
      if (library && (await isInStep(link, library))) this.settle(link.id, { kind: 'synced' });
      else waiting.push(link.id);
    }
    await this.runAll(waiting);
  }

  private async runAll(ids: string[]): Promise<void> {
    const waiting = ids.filter((id) => !this.running.has(id) || void this.again.add(id));
    const work = async () => {
      for (let id = waiting.shift(); id; id = waiting.shift()) await this.run(id);
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  }

  private async run(id: string, options?: { force: boolean }): Promise<LinkState | undefined> {
    this.running.add(id);
    try {
      let state: LinkState | undefined;
      do state = await this.sync.run(id, options);
      while (this.again.delete(id));
      const pause = Math.min(
        (this.retries.get(id)?.pause ?? FIRST_RETRY_MS / 2) * 2,
        LONGEST_RETRY_MS,
      );
      if (state && canRetry(state))
        this.retries.set(id, { at: this.options.timing.now() + pause, pause });
      else this.retries.delete(id);
      await this.changed();
      return state;
    } finally {
      this.running.delete(id);
    }
  }

  private async hasNews({ id, handle, seen }: Link): Promise<boolean> {
    const state = this.states.value.get(id);
    if (!state || this.running.has(id)) return !state;
    if (!this.options.isAllowed()) return state.kind !== 'paused';
    const retry = this.retries.get(id);
    if (retry) return this.options.timing.now() >= retry.at;
    const reason = state.kind === 'disconnected' ? state.reason : undefined;
    if (reason === 'gone') return false;
    if ((await handle.queryPermission({ mode: 'read' })) !== 'granted')
      return reason !== 'permission';
    return handle.getFile().then(
      (file) => reason !== undefined || !isUnchanged(file, seen),
      () => reason !== 'missing',
    );
  }

  // ---- What people do

  /** Follows a file. There is one link for each file of the library and for each local file. */
  async connect(psd: Pick<PsdFile, 'id' | 'projectId' | 'name'>, folder: string, file: NewLink) {
    const { store } = this.options;
    for (const other of await store.links()) {
      const isSame = other.psdId === psd.id || (await other.handle.isSameEntry(file.handle));
      if (isSame) await this.forget(other);
    }
    const { id: psdId, projectId, name } = psd;
    const link: Link = {
      ...file,
      id: crypto.randomUUID(),
      psdId,
      projectId,
      name,
      folder,
      older: [],
    };
    await store.putLink(link);
    await this.changed();
    return link.id;
  }

  /** Compares both sides now. `force` also writes what the link would only report. */
  async update(id: string, force = false): Promise<LinkState | undefined> {
    return this.run(id, { force });
  }

  /** The files on both sides stay where they are. */
  async disconnect(id: string): Promise<void> {
    const { store } = this.options;
    const link = await store.link(id);
    if (!link) return;
    await this.forget(link);
    const folder = (await store.folders()).find(({ id: folderId }) => folderId === link.folderId);
    if (folder) await store.putFolder({ ...folder, ignored: [...folder.ignored, pathOf(link)] });
    await this.changed();
  }

  private async forget({ id }: Link): Promise<void> {
    const { store, server, lock } = this.options;
    await lock(`link ${id}`, () => store.removeLink(id));
    // A copy of the file may take its place.
    this.skipped.clear();
    // The library forgets it by itself after a while.
    await server.unfollow(id).catch(() => undefined);
  }

  async setReceives(id: string, receives: boolean): Promise<void> {
    await this.options.lock(`link ${id}`, async () => {
      const link = await this.options.store.link(id);
      if (link) await this.options.store.putLink({ ...link, receives });
    });
    await this.changed();
    if (receives) await this.run(id);
  }

  async resolve(id: string, choice: 'mine' | 'library', seenHead: string): Promise<void> {
    await this.sync.resolve(id, choice, seenHead);
    await this.changed();
  }

  /**
   * Asks for access again. The browser only lets that happen right after a click. Access to a
   * folder is good for everything in it, so folders come first.
   */
  async allow(ids: readonly string[]): Promise<void> {
    for (const { handle, root, receives } of this.links.value.filter(({ id }) =>
      ids.includes(id),
    )) {
      const mode = receives ? 'readwrite' : 'read';
      for (const entry of [...(root ? [root] : []), handle])
        if ((await handle.queryPermission({ mode })) !== 'granted')
          await entry.requestPermission({ mode });
    }
    await this.runAll([...ids]);
  }

  // ---- Files for editing

  /**
   * Puts the newest version of a file into the folder for editing, in a folder with the name it
   * has in the library. A file that is there already is compared first, like any other.
   */
  async createFile(root: LocalFolder, psd: PsdFile, folderName: string): Promise<string> {
    const folder = await root.getDirectoryHandle(safeName(folderName), { create: true });
    const { base, ending } = /^(?<base>.*?)(?<ending>\.[^.]*)?$/.exec(safeName(psd.name))!.groups!;
    for (let number = 1; ; number += 1) {
      const name = `${base}${number > 1 ? ` (${number})` : ''}${ending ?? ''}`;
      const existing = await folder.getFileHandle(name).catch((error: { name?: string }) => {
        if (error.name !== 'NotFoundError') throw error;
        return undefined;
      });
      // Two folders of the library can have the same name.
      if (existing && (await this.isOfOther(existing, psd.id))) continue;
      const handle = existing ?? (await folder.getFileHandle(name, { create: true }));
      const isEmpty = !existing || (await existing.getFile()).size === 0;
      const place = [root.name, folder.name, name];
      const synced = isEmpty ? EMPTY : null;
      return this.connect(psd, folderName, { handle, place, receives: true, synced, root });
    }
  }

  private async isOfOther(file: LocalFile, psdId: string): Promise<boolean> {
    const others = (await this.options.store.links()).filter((link) => link.psdId !== psdId);
    return isLinked(others, file);
  }

  // ---- Folders

  async connectFolder(projectId: string, folder: string, handle: LocalFolder): Promise<string> {
    const id = crypto.randomUUID();
    const receives = (await handle.queryPermission({ mode: 'readwrite' })) === 'granted';
    const { store } = this.options;
    await store.putFolder({ id, projectId, folder, handle, receives, ignored: [] });
    await this.changed();
    return id;
  }

  /** The files in it are not followed any more either. */
  async disconnectFolder(id: string): Promise<void> {
    const { store } = this.options;
    for (const link of await store.links()) if (link.folderId === id) await this.forget(link);
    await store.removeFolder(id);
    await this.changed();
  }

  /** Links files that are new in linked folders, and adds those the library does not have. */
  async scanFolders(): Promise<void> {
    if (!this.options.isAllowed()) return;
    for (const { id } of await this.options.store.folders())
      await this.options.lock(`folder ${id}`, () => this.scan(id));
  }

  private async scan(id: string): Promise<void> {
    const { store, server, timing } = this.options;
    const root = (await store.folders()).find((folder) => folder.id === id);
    if (!root || (await root.handle.queryPermission({ mode: 'read' })) !== 'granted') return;
    const { handle, projectId, folder, receives, ignored } = root;
    for (const { file, path } of await findFiles(handle)) {
      const place = [handle.name, ...path];
      const links = await store.links();
      if (ignored.includes(path.join('/'))) continue;
      if (links.some((link) => link.folderId === id && pathOf(link) === path.join('/'))) continue;
      if (await isLinked(links, file)) continue;
      const key = `${id} ${path.join('/')}`;
      const now = await file.getFile().catch(() => undefined);
      if (!now || isSame(now, this.skipped.get(key))) continue;
      try {
        const { bytes, hash } = await readContent(file, timing);
        const here = ({ projectId: other }: Match) => other === projectId;
        const [matches = []] = await server.match([{ name: file.name, hash }]);
        const match = best(matches.filter(here), file.name);
        if (match && links.some(({ psdId }) => psdId === match.psdId)) {
          this.skipped.set(key, now);
          continue;
        }
        const link = { handle: file, place, receives, root: handle, folderId: id };
        if (match) {
          const synced = match.isKnown ? hash : null;
          await this.run(
            await this.connect({ ...match, id: match.psdId }, folder, { ...link, synced }),
          );
          continue;
        }
        await server.store(new Blob([bytes]));
        const psd = await server.add(projectId, { name: file.name, hash });
        await this.run(await this.connect(psd, folder, { ...link, synced: hash }));
      } catch (error) {
        // It is being written, or the connection is gone. The next look tries again.
        if (!(error instanceof LocalTrouble || error instanceof ApiError)) throw error;
        if (error instanceof LocalTrouble && error.trouble === 'damaged')
          this.skipped.set(key, now);
      }
    }
  }

  // ---- Finding files again

  /**
   * Links the files of a folder that the library knows. Links belong to one address of the app,
   * so this is needed once when that changes.
   */
  async reconnect(
    folder: LocalFolder,
    wanted: ReadonlySet<string>,
    onProgress: (done: number, all: number) => void,
  ): Promise<{ linked: string[]; unknown: string[] }> {
    const { server, timing } = this.options;
    const files = await findFiles(folder);
    const linked: string[] = [];
    const unknown: string[] = [];
    const taken = new Set<string>();
    for (const [index, { file, path }] of files.entries()) {
      onProgress(index, files.length);
      const content = await readContent(file, timing).catch((error: unknown) => {
        if (error instanceof LocalTrouble) return undefined;
        throw error;
      });
      const [found = []] = content
        ? await server.match([{ name: file.name, hash: content.hash }])
        : [];
      const free = found.filter(({ psdId }) => !taken.has(psdId));
      const match = best(free, file.name, path.at(-2) ?? folder.name, wanted);
      if (!content || !match) {
        unknown.push(path.join('/'));
        continue;
      }
      taken.add(match.psdId);
      const place = [folder.name, ...path];
      const synced = match.isKnown ? content.hash : null;
      const receives = (await file.queryPermission({ mode: 'readwrite' })) === 'granted';
      const psd = { ...match, id: match.psdId };
      const link = { handle: file, place, receives, synced, root: folder };
      linked.push(await this.connect(psd, match.folder, link));
    }
    onProgress(files.length, files.length);
    await this.runAll(linked);
    return { linked, unknown };
  }
}

/** The way to a file inside its linked folder. */
const pathOf = ({ place }: Link) => place.slice(1).join('/');

/** Whether there is nothing to do, which most of the time is so. It reads no content. */
async function isInStep(link: Link, { psd, folder }: LibraryState): Promise<boolean> {
  const { handle, seen, synced, conflict, writing } = link;
  if (conflict || writing || !seen || seen.hash !== synced || synced !== psd.hash) return false;
  const isSamePlace = link.projectId === psd.projectId && link.folder === folder;
  if (link.name !== psd.name || !isSamePlace) return false;
  if ((await handle.queryPermission({ mode: 'read' })) !== 'granted') return false;
  return handle.getFile().then(
    (file) => isUnchanged(file, seen),
    () => false,
  );
}

async function isLinked(links: readonly Link[], file: LocalFile): Promise<boolean> {
  for (const { handle } of links) if (await handle.isSameEntry(file)) return true;
  return false;
}

/**
 * The file of the library that a local one belongs to. The same content decides. With only the
 * name there has to be exactly one in a folder of the same name, or one that was linked before.
 */
export function best(
  matches: readonly Match[],
  name: string,
  folder?: string,
  wanted?: ReadonlySet<string>,
): Match | undefined {
  const rank = (match: Match) =>
    (match.isKnown ? 8 : 0) +
    (wanted?.has(match.psdId) ? 4 : 0) +
    (match.name.normalize('NFC') === name.normalize('NFC') ? 2 : 0) +
    (folder !== undefined && safeName(match.folder) === folder.normalize('NFC') ? 1 : 0);
  const [first, second] = [...matches].sort((a, b) => rank(b) - rank(a));
  if (!first || (second && !first.isKnown && rank(second) === rank(first))) return undefined;
  return first;
}
