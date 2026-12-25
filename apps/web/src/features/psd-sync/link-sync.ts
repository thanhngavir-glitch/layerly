import { ApiError, errorMessage } from '../../app/api.js';
import type { LibraryState, Link, LinkState, LinkStore, SyncServer } from './link.js';
import {
  EMPTY,
  isUnchanged,
  LocalTrouble,
  look,
  readContent,
  sha256,
  type Seen,
  type Timing,
} from './local-files.js';

export type SyncEvent =
  /** The file on this computer is the new version now. */
  { kind: 'updated' | 'newer' | 'conflict'; link: Link; psd: LibraryState['psd'] };
export type LinkSyncOptions = {
  store: LinkStore;
  server: SyncServer;
  timing: Timing;
  /** Runs work on one link at a time, also when several tabs are open. */
  lock<T>(id: string, work: () => Promise<T>): Promise<T>;
  /** Whether what is saved here can go to the library. Without that nothing comes from it either. */
  isAllowed(): boolean;
  onState(id: string, state: LinkState): void;
  onEvent(event: SyncEvent): void;
};

/** Something the person should read as it is. */
class SyncProblem extends Error {}
/** The role of the person changed in the middle of something. */
class Paused extends Error {}

/** Every round ends with a change of the link, and people do not save this often. */
const MAX_ROUNDS = 8;
/** More are only there when somebody never saves what the app updates again and again. */
const MAX_OLDER = 20;
/** How the server refuses people whose role does not change the library. */
const NOT_ALLOWED = 'cannot_write_library';

/**
 * Keeps one file on this computer and its file in the library the same. What a version is gets
 * decided by its content alone, so what the app writes itself is never taken for a change.
 */
export class LinkSync {
  constructor(private readonly options: LinkSyncOptions) {}

  /** `force` writes a newer version to the computer although the link does not do so by itself. */
  async run(id: string, { force = false } = {}): Promise<LinkState | undefined> {
    return this.options.lock(id, () => this.runLocked(id, force));
  }

  private async runLocked(id: string, force: boolean): Promise<LinkState | undefined> {
    const { store, onState } = this.options;
    let state: LinkState | undefined;
    try {
      for (let round = 0; round < MAX_ROUNDS && !state; round += 1) {
        const link = await store.link(id);
        if (!link) return undefined;
        state = await this.step(link, force);
      }
      state ??= { kind: 'changed', reason: 'busy' };
    } catch (error) {
      state = stateOf(error);
    }
    onState(id, state);
    return state;
  }

  /**
   * The person decided a conflict. The version from here may have been deleted by then, because
   * somebody picked another one. Then the file on this computer still has it.
   */
  async resolve(id: string, choice: 'mine' | 'library', seenHead: string): Promise<void> {
    const { store, server, lock, isAllowed, onState } = this.options;
    await lock(id, async () => {
      const link = await store.link(id);
      if (!link?.conflict) return;
      if (!isAllowed()) return onState(id, { kind: 'paused' });
      const { hash, versionId } = link.conflict;
      if (choice === 'mine') {
        const isThere = await server.restore(link.psdId, versionId, seenHead).then(
          () => true,
          (error: unknown) => {
            if (error instanceof ApiError && error.status === 404) return false;
            throw error;
          },
        );
        // What is on the disk is the current version now, and Photoshop has nothing else.
        const settled = { ...link, conflict: undefined, synced: hash, older: [] };
        if (isThere) await store.putLink(settled);
        else await this.sendAgain({ ...settled, synced: seenHead });
      } else await store.putLink({ ...link, conflict: undefined, synced: hash });
      await this.runLocked(id, choice === 'library');
    });
  }

  /** Returns the state when there is nothing more to do. */
  private async step(link: Link, force: boolean): Promise<LinkState | undefined> {
    const { store, server, onState, onEvent, timing, isAllowed } = this.options;
    if (!isAllowed()) return { kind: 'paused' };
    if ((await link.handle.queryPermission({ mode: 'read' })) !== 'granted')
      return { kind: 'disconnected', reason: 'permission' };

    if (!link.seen) onState(link.id, { kind: 'checking' });
    const local = await look(link.handle, link.seen, timing, isNew(link));
    if (link.writing) return void (await store.putLink(afterWriting(link, local)));

    const [library] = await server.follow([
      { id: link.id, psdId: link.psdId, hash: link.synced ?? local.hash },
    ]);
    if (!library) return { kind: 'disconnected', reason: 'gone' };
    const { psd, isKnown, folder } = library;
    const current: Link = {
      ...link,
      ...{ seen: local, name: psd.name, folder, projectId: psd.projectId },
    };

    if (local.hash === psd.hash) {
      const older = link.synced === local.hash ? link.older : [];
      const next = { ...current, older, synced: local.hash, conflict: undefined };
      await store.putLink({ ...next, toldAbout: local.hash });
      return { kind: 'synced' };
    }
    // It waits for the person, although the library has it by now.
    if (link.conflict?.hash === local.hash) {
      await store.putLink(current);
      return { kind: 'conflict' };
    }
    if (link.synced === null && isKnown)
      return void (await store.putLink({ ...current, synced: local.hash }));

    const isBlank = local.hash === EMPTY;
    if (local.hash === link.synced && (isKnown || isBlank)) {
      const canWrite = (await link.handle.queryPermission({ mode: 'readwrite' })) === 'granted';
      if (canWrite && (force || link.receives || isBlank)) return this.receive(current, library);
      if (link.toldAbout !== psd.hash) onEvent({ kind: 'newer', link: current, psd });
      await store.putLink({ ...current, conflict: undefined, toldAbout: psd.hash });
      return { kind: 'newer', needsPermission: !canWrite };
    }

    return this.send(current, local);
  }

  /** The person has seen what the library has and wants this file instead. */
  private async sendAgain(link: Link): Promise<void> {
    await this.send(link, await look(link.handle, link.seen, this.options.timing));
  }

  /** Sends what was saved here. The library decides whether it is the next version. */
  private async send(link: Link, local: Seen): Promise<LinkState | undefined> {
    const { store, server, onState, onEvent, timing } = this.options;
    onState(link.id, { kind: 'uploading', progress: 0 });
    const content = await readContent(link.handle, timing);
    // It was saved once more since it was looked at.
    if (content.hash !== local.hash) return undefined;
    // An unknown file is not based on anything, which makes the library keep both.
    const base = link.synced ?? local.hash;
    const file = { hash: local.hash, base, older: link.older };
    const blob = new Blob([content.bytes]);
    await server.store(blob, (progress) => onState(link.id, { kind: 'uploading', progress }));
    const { version, psd } = await server.save(link.psdId, file).catch(async (error: unknown) => {
      if (!(error instanceof ApiError) || error.code !== 'no_content') throw error;
      // It was cleaned up as something nobody uses right after it was sent.
      await server.store(blob);
      return server.save(link.psdId, file);
    });
    if (!version.isConflict) {
      const next = { ...link, synced: local.hash, older: [], conflict: undefined };
      return void (await store.putLink({ ...next, toldAbout: local.hash }));
    }
    const next: Link = { ...link, conflict: { hash: local.hash, versionId: version.id } };
    await store.putLink(next);
    onEvent({ kind: 'conflict', link: next, psd });
    return undefined;
  }

  /**
   * Writes the version of the library over a file that is exactly a version the library knows.
   * The browser writes next to the file and exchanges both at the end, so an interruption leaves
   * the old one as it was.
   */
  private async receive(link: Link, library: LibraryState): Promise<LinkState | undefined> {
    const { store, server, onState, onEvent, timing, isAllowed } = this.options;
    const { psd, versionId } = library;
    onState(link.id, { kind: 'updating' });
    const content = await server.fetchVersion(psd.id, versionId);
    if ((await sha256(await content.arrayBuffer())) !== psd.hash)
      throw new SyncProblem('The file was damaged on the way. It will be loaded again.');

    const before = await readContent(link.handle, timing, isNew(link));
    if (before.hash !== link.synced) return undefined;
    if (!isAllowed()) return { kind: 'paused' };
    const writing = { from: before.hash, to: psd.hash };
    const marked = { ...link, writing };
    await store.putLink(marked);
    const target = await link.handle.createWritable({ mode: 'exclusive' });
    try {
      await target.write(content);
      if (!isUnchanged(await link.handle.getFile(), before)) {
        await target.abort();
        return void (await store.putLink({ ...link, seen: undefined }));
      }
      if (!isAllowed()) throw new Paused();
      await target.close();
    } catch (error) {
      await target.abort().catch(() => undefined);
      throw error;
    }

    const after = await look(link.handle, undefined, timing, isNew(link));
    const next = afterWriting(marked, after);
    if (after.hash !== psd.hash) {
      await store.putLink(next);
      if (after.hash === before.hash) throw new SyncProblem('The file could not be updated.');
      return undefined;
    }
    await store.putLink({ ...next, updatedAt: timing.now(), toldAbout: psd.hash });
    if (before.hash !== EMPTY) onEvent({ kind: 'updated', link: next, psd });
    return undefined;
  }
}

/**
 * What the app wrote is there, or what was there before still is. Anything else was saved by the
 * person, who may have had either of them open.
 */
function afterWriting({ writing, ...link }: Link, seen: Seen): Link {
  const { from, to } = writing!;
  if (seen.hash === from) return { ...link, seen };
  const older = from === EMPTY ? [] : [...link.older.filter((hash) => hash !== from), from];
  return { ...link, seen, synced: to, conflict: undefined, older: older.slice(-MAX_OLDER) };
}

/** The app has made the file for a version, and it has nothing in it yet. */
const isNew = ({ synced }: Link) => synced === EMPTY;

function stateOf(error: unknown): LinkState {
  if (error instanceof LocalTrouble)
    return error.trouble === 'missing'
      ? { kind: 'disconnected', reason: 'missing' }
      : { kind: 'changed', reason: error.trouble };
  if (error instanceof Paused || (error instanceof ApiError && error.code === NOT_ALLOWED))
    return { kind: 'paused' };
  if (error instanceof SyncProblem) return { kind: 'failed', message: error.message };
  const { name } = (error ?? {}) as { name?: string };
  // Access was taken back between asking and using it.
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return { kind: 'disconnected', reason: 'permission' };
  if (name === 'NotFoundError') return { kind: 'disconnected', reason: 'missing' };
  if (name === 'NoModificationAllowedError' || name === 'InvalidStateError')
    return {
      kind: 'failed',
      message: 'Another program is using the file. It will be tried again.',
    };
  if (name === 'QuotaExceededError')
    return { kind: 'failed', message: 'There is not enough space on this computer.' };
  if (error instanceof ApiError && (error.status === 0 || error.status >= 500))
    return { kind: 'disconnected', reason: 'offline' };
  return { kind: 'failed', message: errorMessage(error) };
}
