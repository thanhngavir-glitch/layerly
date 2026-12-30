import { beforeEach, describe, expect, it } from 'vitest';
import type { Link } from './link.js';
import { findFiles, sha256 } from './local-files.js';
import { best, SyncEngine, type SyncMessage } from './sync-engine.js';
import { newPsd, TestClock, TestFile, TestFolder, TestLibrary, TestStore } from './test-disk.js';

let clock: TestClock;
let library: TestLibrary;
/** What the page knows about the role of the person. */
let isAllowed: boolean;
let store: TestStore;
let engine: SyncEngine;
let first: Uint8Array<ArrayBuffer>;
let hash: string;
let events: { tab: number; kind: string }[];

/** Several tabs of one browser: they share what is stored, the locks, and what they tell. */
function openTabs(count: number): SyncEngine[] {
  const running = new Map<string, Promise<unknown>>();
  const tabs: SyncEngine[] = [];
  for (let tab = 0; tab < count; tab += 1)
    tabs.push(
      new SyncEngine({
        ...{ store, server: library, timing: clock, isAllowed: () => isAllowed },
        lock: (name, work) => {
          const next = (running.get(name) ?? Promise.resolve()).then(work);
          running.set(
            name,
            next.catch(() => undefined),
          );
          return next;
        },
        tell: (message: SyncMessage) =>
          tabs.forEach((other, index) => index !== tab && other.hear(message)),
        onEvent: ({ kind }) => events.push({ tab, kind }),
      }),
    );
  return tabs;
}
const connect = (file: TestFile, more: Partial<Link> = {}) =>
  engine.connect(library.psd(), 'Folder', {
    ...{ handle: file, place: [file.name], receives: true, synced: hash },
    ...more,
  });
const stateOf = (psdId = 'psd') => engine.states.value.get(engine.linkOf(psdId)!.id);

beforeEach(async () => {
  isAllowed = true;
  [clock, library, store, events] = [new TestClock(), new TestLibrary(), new TestStore(), []];
  first = newPsd();
  ({ hash } = await library.put(first));
  engine = openTabs(1)[0]!;
});

describe('watching files', () => {
  it('sends a save, writes a new version, and otherwise reads and sends nothing', async () => {
    const file = new TestFile('a.psd', clock, first);
    await connect(file);
    await engine.check();
    expect(stateOf()).toEqual({ kind: 'synced' });
    const next = newPsd();
    file.put(next);
    await engine.lookAround();
    expect(library.head).toBe(await sha256(next));
    await library.put(first);
    await engine.check('another project');
    expect(file.bytes).toBe(next);
    await engine.check('project');
    expect(await sha256(file.bytes!)).toBe(hash);
    let reads = 0;
    const getFile = file.getFile.bind(file);
    file.getFile = async () => {
      const opened = await getFile();
      const read = opened.arrayBuffer;
      opened.arrayBuffer = () => ((reads += 1), read());
      return opened;
    };
    for (let round = 0; round < 3; round += 1) {
      await engine.lookAround();
      await engine.check();
    }
    expect(reads).toBe(0);
    expect(library.saves).toHaveLength(1);
  });

  it('follows a file into another folder, also one of the same name', async () => {
    const file = new TestFile('a.psd', clock, first);
    await connect(file);
    await engine.check();
    library.projectId = 'other';
    // The news names both folders.
    await engine.check('other', 'project');
    expect(engine.linkOf('psd')).toMatchObject({ projectId: 'other' });
    const next = newPsd();
    await library.put(next);
    await engine.check('other');
    expect(await sha256(file.bytes!)).toBe(await sha256(next));
    expect(library.saves).toEqual([]);
  });

  it('catches up with both sides when the app is opened again', async () => {
    const file = new TestFile('a.psd', clock, first);
    await connect(file);
    await engine.check();
    const next = newPsd();
    await library.put(next);
    engine = openTabs(1)[0]!;
    await engine.load();
    await engine.check();
    expect(await sha256(file.bytes!)).toBe(await sha256(next));
    expect(events).toEqual([{ tab: 0, kind: 'updated' }]);
  });

  it('tries again by itself when the connection or the permission is back', async () => {
    const file = new TestFile('a.psd', clock, first);
    await connect(file);
    await engine.check();
    library.isOnline = false;
    const next = newPsd();
    file.put(next);
    await engine.lookAround();
    expect(stateOf()).toEqual({ kind: 'disconnected', reason: 'offline' });
    library.isOnline = true;
    await engine.lookAround();
    expect(library.saves).toEqual([]);
    clock.time += 5000;
    await engine.lookAround();
    expect(library.head).toBe(await sha256(next));

    file.permission.read = 'prompt';
    await engine.lookAround();
    expect(stateOf()).toEqual({ kind: 'disconnected', reason: 'permission' });
    file.permission.read = 'granted';
    await engine.lookAround();
    expect(stateOf()).toEqual({ kind: 'synced' });
    file.remove();
    await engine.lookAround();
    expect(stateOf()).toEqual({ kind: 'disconnected', reason: 'missing' });
    file.put(next);
    await engine.lookAround();
    expect(stateOf()).toEqual({ kind: 'synced' });
  });

  it('does not miss a version that arrives while it is busy with the file', async () => {
    const file = new TestFile('a.psd', clock, first);
    await connect(file);
    await engine.check();
    const follow = library.follow.bind(library);
    let isAsked = false;
    library.follow = async (links) => {
      const answer = await follow(links);
      if (!isAsked) {
        isAsked = true;
        await library.put(newPsd());
        void engine.check();
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return answer;
    };
    await engine.update(engine.linkOf('psd')!.id);
    await expect.poll(async () => sha256(file.bytes!)).toBe(library.head);
  });

  it('works the same when two tabs do it at once', async () => {
    const [one, two] = openTabs(2) as [SyncEngine, SyncEngine];
    engine = one;
    const file = new TestFile('a.psd', clock, first);
    const id = await connect(file);
    await Promise.all([one.check(), two.check()]);
    file.put(newPsd());
    await Promise.all([one.lookAround(), two.lookAround(), two.update(id), one.check()]);
    expect(library.versions).toHaveLength(2);
    await library.put(newPsd());
    await Promise.all([one.check(), two.check()]);
    expect(file.writes).toBe(1);
    expect(two.states.value.get(id)).toEqual({ kind: 'synced' });
    // Each tab hears of it once.
    expect(events.map(({ tab }) => tab).sort()).toEqual([0, 1]);
  });
});

describe('links', () => {
  it('exist once for each file, here and in the library', async () => {
    const [one, two] = [new TestFile('a.psd', clock, first), new TestFile('b.psd', clock, first)];
    await connect(one);
    await connect(two);
    expect((await store.links()).map(({ handle }) => handle)).toEqual([two]);
    await engine.connect({ ...library.psd(), id: 'other' }, 'Folder', {
      ...{ handle: two, place: ['b.psd'], receives: true, synced: null },
    });
    expect((await store.links()).map(({ psdId }) => psdId)).toEqual(['other']);
  });

  it('do not come back when they are removed while the file is compared', async () => {
    const file = new TestFile('a.psd', clock, first);
    const id = await connect(file);
    file.put(newPsd());
    await Promise.all([engine.update(id), engine.disconnect(id)]);
    expect(await store.links()).toEqual([]);
    expect(file.bytes).toBeDefined();
  });

  it('start to write when the person allows it', async () => {
    const file = new TestFile('a.psd', clock, first);
    file.permission.readwrite = 'prompt';
    const id = await connect(file);
    await library.put(newPsd());
    await engine.check();
    expect(stateOf()).toEqual({ kind: 'newer', needsPermission: true });
    file.requestPermission = async ({ mode }) => (file.permission[mode] = 'granted');
    await engine.allow([id]);
    expect(stateOf()).toEqual({ kind: 'synced' });
    await engine.setReceives(id, false);
    await library.put(newPsd());
    await engine.check();
    expect(stateOf()).toEqual({ kind: 'newer', needsPermission: false });
  });
});

describe('a file for editing', () => {
  it('is put into a folder with the name it has in the library', async () => {
    const root = new TestFolder('Work', clock);
    const id = await engine.createFile(root, library.psd(), 'Tết: 2027');
    expect(await engine.update(id)).toEqual({ kind: 'synced' });
    const [{ path, file }] = (await findFiles(root)) as [{ path: string[]; file: TestFile }];
    expect(path).toEqual(['Tết_ 2027', 'a.psd']);
    expect(await sha256(file.bytes!)).toBe(hash);
    expect(engine.links.value[0]).toMatchObject({ place: ['Work', 'Tết_ 2027', 'a.psd'] });
  });

  it('never replaces a file with other work in it', async () => {
    const mine = newPsd();
    const existing = new TestFile('a.psd', clock, mine);
    const root = new TestFolder('Work', clock, [new TestFolder('Folder', clock, [existing])]);
    const id = await engine.createFile(root, library.psd(), 'Folder');
    expect(await engine.update(id)).toEqual({ kind: 'conflict' });
    expect(existing.bytes).toBe(mine);
    expect(library.versions.at(-1)).toMatchObject({ isConflict: true, hash: await sha256(mine) });
  });

  it('gets another name when the place belongs to another file of the library', async () => {
    const root = new TestFolder('Work', clock);
    await engine.createFile(root, { ...library.psd(), id: 'other' }, 'Folder');
    await engine.createFile(root, library.psd(), 'Folder');
    expect((await findFiles(root)).map(({ path }) => path[1])).toEqual(['a (2).psd', 'a.psd']);
    expect(await store.links()).toHaveLength(2);
  });
});

describe('a linked folder', () => {
  const open = async (...files: (TestFile | TestFolder)[]) => {
    const folder = new TestFolder('Local', clock, files);
    const id = await engine.connectFolder('project', 'Folder', folder);
    await engine.scanFolders();
    return { folder, id };
  };

  it('links what the library has, adds what is new, and leaves other files alone', async () => {
    const { folder } = await open(
      new TestFile('renamed.psd', clock, first),
      new TestFile('notes.txt', clock, first),
      new TestFile('.hidden.psd', clock, newPsd()),
      new TestFile('~tmp.psd', clock, newPsd()),
      new TestFolder('Inside', clock, [new TestFile('new.PSD', clock, newPsd())]),
    );
    expect(library.added).toMatchObject([{ projectId: 'project', name: 'new.PSD' }]);
    const names = async () => (await store.links()).map(({ place }) => place.join('/')).sort();
    expect(await names()).toEqual(['Local/Inside/new.PSD', 'Local/renamed.psd']);
    folder.entries.push(new TestFile('later.psd', clock, newPsd()));
    await engine.scanFolders();
    await engine.scanFolders();
    expect(library.added.map(({ name }) => name)).toEqual(['new.PSD', 'later.psd']);
  });

  it('waits for a file that is still being written', async () => {
    const half = new TestFile('new.psd', clock, newPsd().slice(0, 60));
    await open(half);
    expect(library.added).toEqual([]);
    half.put(newPsd());
    await engine.scanFolders();
    expect(library.added).toHaveLength(1);
  });

  it('reads files it cannot link only once, until they change', async () => {
    const copy = new TestFile('b copy.psd', clock, first);
    const half = new TestFile('half.psd', clock, newPsd().slice(0, 60));
    await open(new TestFile('a.psd', clock, first), copy, half);
    await engine.scanFolders();
    expect([copy.reads, half.reads]).toEqual([1, 1]);
    expect(await store.links()).toHaveLength(1);
    copy.put(newPsd());
    await engine.scanFolders();
    expect(library.added).toMatchObject([{ name: 'b copy.psd' }]);
  });

  it('does not link a file again that was taken out, or anything after it is not linked', async () => {
    const { folder, id } = await open(new TestFile('a.psd', clock, first));
    await engine.disconnect(engine.linkOf('psd')!.id);
    await engine.scanFolders();
    expect(await store.links()).toEqual([]);
    folder.entries.push(new TestFile('b.psd', clock, newPsd()));
    await engine.scanFolders();
    await engine.disconnectFolder(id);
    await engine.scanFolders();
    expect(await store.links()).toEqual([]);
  });
});

describe('finding files again', () => {
  it('goes by content first, and says which files it does not know', async () => {
    const file = new TestFile('renamed.psd', clock, first);
    const folder = new TestFolder('Local', clock, [
      new TestFolder('Folder', clock, [file]),
      new TestFile('strange.psd', clock, newPsd()),
    ]);
    const next = newPsd();
    await library.put(next);
    const steps: number[] = [];
    const result = await engine.reconnect(folder, new Set(), (done) => steps.push(done));
    expect(result).toMatchObject({ linked: [engine.linkOf('psd')!.id], unknown: ['strange.psd'] });
    expect(steps).toEqual([0, 1, 2]);
    // An earlier version is updated like any other.
    expect(await sha256(file.bytes!)).toBe(await sha256(next));
  });

  it('asks about a file that has the name but was changed in the meantime', async () => {
    const mine = newPsd();
    const file = new TestFile('a.psd', clock, mine);
    await engine.reconnect(new TestFolder('Folder', clock, [file]), new Set(), () => undefined);
    expect(stateOf()).toEqual({ kind: 'conflict' });
    expect(file.bytes).toBe(mine);
  });

  const match = (psdId: string, folder: string, isKnown = false, name = 'a.psd') => ({
    ...{ psdId, projectId: folder, folder, name, isKnown },
  });
  it('does not guess between files with the same name', () => {
    const [one, two] = [match('1', 'One'), match('2', 'Two')];
    expect(best([one, two], 'a.psd')).toBeUndefined();
    expect(best([one, two], 'a.psd', 'Two')).toBe(two);
    expect(best([one, two], 'a.psd', 'Desktop', new Set(['1']))).toBe(one);
    const same = match('3', 'Three', true, 'b.psd');
    expect(best([one, two, same], 'a.psd', 'One')).toBe(same);
    expect(best([], 'a.psd')).toBeUndefined();
  });
});

describe('a role that may not change the library', () => {
  it('stops for all files and folders without asking the server, and goes on later', async () => {
    const file = new TestFile('a.psd', clock, first);
    await connect(file);
    await engine.check();
    const other = new TestFile('new.psd', clock, newPsd());
    await engine.connectFolder('project', 'Folder', new TestFolder('art', clock, [other]));
    isAllowed = false;
    library.isWritable = false;
    library.asked.length = 0;
    const mine = newPsd();
    file.put(mine);
    await library.put(newPsd());
    await engine.check();
    expect(stateOf()).toEqual({ kind: 'paused' });
    await engine.lookAround();
    await engine.check('project');
    await engine.scanFolders();
    await engine.update(engine.linkOf('psd')!.id, true);
    expect(library.asked).toEqual([]);
    expect(library.added).toEqual([]);
    expect([file.bytes, file.writes]).toEqual([mine, 0]);

    isAllowed = true;
    library.isWritable = true;
    await engine.check();
    await engine.scanFolders();
    expect(stateOf()).toEqual({ kind: 'conflict' });
    expect(file.bytes).toBe(mine);
    expect(library.added).toHaveLength(1);
  });

  it('asks now and then when only the server says so', async () => {
    const file = new TestFile('a.psd', clock, first);
    await connect(file);
    library.isWritable = false;
    await engine.check();
    expect(stateOf()).toEqual({ kind: 'paused' });
    library.asked.length = 0;
    await engine.lookAround();
    expect(library.asked).toEqual([]);
    library.isWritable = true;
    clock.time += 5000;
    await engine.lookAround();
    expect(stateOf()).toEqual({ kind: 'synced' });
  });
});
