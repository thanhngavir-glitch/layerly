import { Signal } from '@design-studio/editor-engine';
import { ApiError } from '../../app/api.js';
import { may } from '../../app/roles.js';
import { useAppStore } from '../../app/store.js';
import type { PsdFile } from '../psd-library/library.js';
import { watchLibrary } from '../psd-library/live-updates.js';
import { openLinkDatabase } from './link-database.js';
import type { LinkStore } from './link.js';
import { pickers, type LocalFile, type LocalFolder } from './local-files.js';
import { syncServer } from './sync-api.js';
import { SyncEngine, type SyncEngineOptions, type SyncMessage } from './sync-engine.js';

type SyncEventInfo = Parameters<SyncEngineOptions['onEvent']>[0];
/** What works on files of this computer, for the person who is signed in. */
export type Sync = { engine: SyncEngine; store: LinkStore };

/** Nothing when nobody is signed in, or when this browser cannot keep access to files. */
export const sync = new Signal<Sync | undefined>(undefined);

const LOOK_EVERY_MS = 4000;
const SCAN_EVERY_MS = 20_000;

type Observer = { observe(entry: LocalFile | LocalFolder): Promise<void>; disconnect(): void };
type ObserverClass = new (onChange: () => void) => Observer;

/** Follows the links of one person until the result is called. */
export function startSync(userId: string, onEvent: (event: SyncEventInfo) => void): () => void {
  if (!pickers()) return () => undefined;
  const name = `psd-sync ${userId}`;
  const channel = new BroadcastChannel(name);
  const stopping = new AbortController();
  const store = openLinkDatabase(userId);
  const engine = new SyncEngine({
    ...{ store, server: syncServer, onEvent },
    isAllowed: () => may('writeLibrary'),
    timing: { now: Date.now, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
    lock: (key, work) => navigator.locks.request(`${name} ${key}`, work),
    tell: (message) => !stopping.signal.aborted && channel.postMessage(message),
  });
  channel.onmessage = ({ data }) => engine.hear(data as SyncMessage);
  sync.publish({ engine, store });
  void engine.load().then(() =>
    // The browser gives it to one tab, and to the next one when that is closed.
    navigator.locks
      .request(`${name} watching`, { signal: stopping.signal }, () =>
        watch(engine, stopping.signal),
      )
      .catch(() => undefined),
  );
  return () => {
    stopping.abort();
    channel.close();
    sync.publish(undefined);
  };
}

/** Looks after all links until the tab is closed or the person signs out. */
function watch(engine: SyncEngine, signal: AbortSignal): Promise<void> {
  /** Runs once at a time. Being asked in between means once more. */
  const calm = (work: () => Promise<void>) => {
    let running = false;
    let isAskedAgain = false;
    return async () => {
      isAskedAgain = running;
      if (running) return;
      running = true;
      try {
        do {
          isAskedAgain = false;
          await work();
        } while (isAskedAgain && !signal.aborted);
      } catch (error) {
        // Every file reports its own problems, so this one is about all of them.
        if (!(error instanceof ApiError)) console.error(error);
      } finally {
        running = false;
      }
    };
  };
  const look = calm(() => engine.lookAround());
  const scan = calm(() => engine.scanFolders());
  const check = calm(() => engine.check());
  const checkEverything = () => void check().then(scan);
  const onVisible = () => document.visibilityState === 'visible' && checkEverything();

  let stopLibrary: (() => void) | undefined;
  let observer: Observer | undefined;
  let observed = '';
  const Observing = (window as { FileSystemObserver?: ObserverClass }).FileSystemObserver;
  /** Nothing is kept open for people who have not linked anything. */
  const follow = () => {
    const links = engine.links.value;
    const folders = engine.folders.value;
    if (links.length + folders.length === 0) {
      stopLibrary?.();
      stopLibrary = undefined;
    } else
      stopLibrary ??= watchLibrary(({ projectId, others = [], about }) => {
        // What people write about a file never changes it.
        if (about) return;
        if (projectId) void engine.check(projectId, ...others).catch(() => undefined);
        else checkEverything();
      });
    const key = [...links, ...folders].map(({ id }) => id).join();
    if (key === observed || !Observing) return;
    observed = key;
    observer?.disconnect();
    // Files that cannot be observed are looked at from time to time anyway.
    observer = new Observing(() => {
      void look();
      if (engine.folders.value.length > 0) void scan();
    });
    for (const { handle } of [...links, ...folders])
      void observer.observe(handle).catch(() => undefined);
  };
  const stopFollowing = [engine.links, engine.folders].map((signal_) => signal_.subscribe(follow));
  const timers = [
    setInterval(() => void look(), LOOK_EVERY_MS),
    setInterval(() => void scan(), SCAN_EVERY_MS),
  ];
  // Everything stops, or goes on, as soon as the role of the person changes.
  const stopRole = useAppStore.subscribe(({ user }, { user: before }) => {
    if (user && user.capabilities.writeLibrary !== before?.capabilities.writeLibrary) checkEverything();
  });
  window.addEventListener('online', checkEverything);
  document.addEventListener('visibilitychange', onVisible);
  follow();
  checkEverything();
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => {
      timers.forEach(clearInterval);
      stopFollowing.forEach((stop) => stop());
      stopLibrary?.();
      stopRole();
      observer?.disconnect();
      window.removeEventListener('online', checkEverything);
      document.removeEventListener('visibilitychange', onVisible);
      resolve();
    });
  });
}

const PSD_FILES = {
  id: 'psd-files',
  types: [
    { description: 'Photoshop files', accept: { 'image/vnd.adobe.photoshop': ['.psd', '.psb'] } },
  ],
};

/** Nothing when the person closed the picker. */
async function picked<T>(picking: Promise<T>): Promise<T | undefined> {
  return picking.catch((error: { name?: string }) => {
    if (error.name !== 'AbortError') throw error;
    return undefined;
  });
}
export const pickFiles = (multiple: boolean) =>
  picked(pickers()!.showOpenFilePicker({ ...PSD_FILES, multiple })).then((files) => files ?? []);
export const pickFolder = (id: string) =>
  picked(pickers()!.showDirectoryPicker({ id, mode: 'readwrite' }));

/** A file that was just uploaded, and where it came from. */
export type Uploaded = { psd: PsdFile; hash: string; folder: string; handle: LocalFile };
