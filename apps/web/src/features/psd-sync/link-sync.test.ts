import { beforeEach, describe, expect, it } from 'vitest';
import type { Link, LinkState } from './link.js';
import { LinkSync, type SyncEvent } from './link-sync.js';
import { sha256 } from './local-files.js';
import { newPsd, TestClock, TestFile, TestLibrary, TestStore } from './test-disk.js';

let clock: TestClock;
let library: TestLibrary;
/** What the page knows about the role of the person. */
let isAllowed: boolean;
let store: TestStore;
let file: TestFile;
let sync: LinkSync;
let states: LinkState[];
let events: SyncEvent[];
let first: Uint8Array<ArrayBuffer>;

function openSync(): LinkSync {
  const running = new Map<string, Promise<unknown>>();
  return new LinkSync({
    ...{ store, server: library, timing: clock, isAllowed: () => isAllowed },
    lock: (id, work) => {
      const next = (running.get(id) ?? Promise.resolve()).then(work);
      running.set(
        id,
        next.catch(() => undefined),
      );
      return next;
    },
    onState: (_, state) => states.push(state),
    onEvent: (event) => events.push(event),
  });
}
const link = async (): Promise<Link> => (await store.link('link'))!;
const change = async (values: Partial<Link>) => store.putLink({ ...(await link()), ...values });
const isInStep = async (bytes: Uint8Array) => {
  expect(await sha256(file.bytes!)).toBe(await sha256(new Uint8Array(bytes)));
  expect(library.head).toBe(await sha256(new Uint8Array(bytes)));
};

beforeEach(async () => {
  isAllowed = true;
  [clock, library, store, states, events] = [
    new TestClock(),
    new TestLibrary(),
    new TestStore(),
    [],
    [],
  ];
  first = newPsd();
  const { hash } = await library.put(first);
  file = new TestFile('a.psd', clock, first);
  sync = openSync();
  await store.putLink({
    ...{ id: 'link', psdId: 'psd', projectId: 'project', name: 'a.psd', folder: 'Folder' },
    ...{ place: ['a.psd'], handle: file, receives: true, synced: hash, older: [] },
  });
});

describe('a save on this computer', () => {
  /** What Photoshop and other programs do when they save. Each step is 300 ms after the last. */
  const ways: Record<string, (next: Uint8Array<ArrayBuffer>) => (() => void)[]> = {
    'to another file that takes the place of this one': (next) => [
      () => file.remove(),
      () => file.put(next),
    ],
    'into the file, bit by bit': (next) => [
      () => file.put(next.slice(0, 40)),
      () => file.put(next.slice(0, next.length >> 1)),
      () => file.put(next.slice(0, next.length - 1)),
      () => file.put(next),
    ],
    'after making room for all of it': (next) => [
      () => file.put(new Uint8Array(next.length)),
      () => file.put(new Uint8Array(next.map((byte, at) => (at < next.length / 2 ? byte : 0)))),
      () => file.put(next),
    ],
    'into an empty file': (next) => [() => file.put(new Uint8Array(0)), () => file.put(next)],
  };

  it.each(Object.keys(ways))('is sent once and as a whole when written %s', async (way) => {
    const next = newPsd();
    const [start, ...rest] = ways[way]!(next);
    start!();
    rest.forEach((step, index) => clock.after(300 * (index + 1), step));
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
    expect(library.saves).toHaveLength(1);
    expect(file.writes).toBe(0);
  });

  it('waits when a program needs very long, and never sends a part', async () => {
    const next = newPsd(200);
    file.put(next.slice(0, 1000));
    for (let at = 1; at < 200; at += 1)
      clock.after(300 * at, () => file.put(next.slice(0, 1000 + at)));
    clock.after(60_000, () => file.put(next));
    expect(await sync.run('link')).toEqual({ kind: 'changed', reason: 'busy' });
    expect(library.saves).toEqual([]);
    await clock.wait(60_000);
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
  });

  it('is not sent when the file stays incomplete, and says so', async () => {
    file.put(newPsd().slice(0, 100));
    expect(await sync.run('link')).toEqual({ kind: 'changed', reason: 'damaged' });
    expect(library.versions).toHaveLength(1);
  });

  it('follows right after the one before', async () => {
    const [second, third] = [newPsd(), newPsd()];
    file.put(second);
    const save = library.save.bind(library);
    library.save = async (...file_) => {
      library.save = save;
      const answer = await save(...file_);
      file.put(third);
      return answer;
    };
    await sync.run('link');
    await sync.run('link');
    await isInStep(third);
    expect(library.versions.map(({ isConflict }) => isConflict)).toEqual([false, false, false]);
  });

  it('works while the library still processes the version before', async () => {
    library.status = 'processing';
    const next = newPsd();
    file.put(next);
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
  });

  it('waits for the connection, and is not sent twice when only the answer was lost', async () => {
    const next = newPsd();
    file.put(next);
    library.isOnline = false;
    expect(await sync.run('link')).toEqual({ kind: 'disconnected', reason: 'offline' });
    library.isOnline = true;
    library.loseNextAnswer = true;
    expect(await sync.run('link')).toEqual({ kind: 'disconnected', reason: 'offline' });
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    expect(library.versions).toHaveLength(2);
    expect((await link()).older).toEqual([]);
  });

  it('is sent again when the library cleaned up its content in between', async () => {
    file.put(newPsd());
    library.forgetNextContent = true;
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    expect(library.versions).toHaveLength(2);
  });
});

describe('a new version in the library', () => {
  it('is written to the file, and is not taken for a change by the person', async () => {
    const next = newPsd();
    await library.put(next);
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
    expect(events).toMatchObject([{ kind: 'updated', psd: { version: 2 } }]);
    for (let round = 0; round < 3; round += 1) await sync.run('link');
    expect(library.saves).toEqual([]);
    expect(file.writes).toBe(1);
  });

  it('is only reported when the person does not want it written, until they do', async () => {
    await change({ receives: false });
    const next = newPsd();
    await library.put(next);
    const newer = { kind: 'newer', needsPermission: false };
    expect(await sync.run('link')).toEqual(newer);
    expect(await sync.run('link')).toEqual(newer);
    expect(events).toMatchObject([{ kind: 'newer' }]);
    expect(file.bytes).toBe(first);
    expect(await sync.run('link', { force: true })).toEqual({ kind: 'synced' });
    await isInStep(next);
  });

  it('waits for the permission to write', async () => {
    file.permission.readwrite = 'prompt';
    await library.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'newer', needsPermission: true });
    expect(file.bytes).toBe(first);
  });

  it('is an earlier version that somebody brought back', async () => {
    const second = newPsd();
    await library.put(second);
    await sync.run('link');
    await library.put(first);
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(first);
  });

  it('never goes over something the history does not have', async () => {
    const { hash } = await library.put(newPsd());
    library.versions.shift();
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(file.bytes).toBe(first);
    expect(library.head).toBe(hash);
    expect(library.versions.at(-1)).toMatchObject({ isConflict: true, hash: await sha256(first) });
  });

  it('never goes over what is saved while it is being written', async () => {
    await library.put(newPsd());
    const mine = newPsd();
    file.beforeClose = () => {
      file.beforeClose = undefined;
      file.put(mine);
    };
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(file.bytes).toBe(mine);
    expect(library.versions.at(-1)).toMatchObject({ isConflict: true, hash: await sha256(mine) });
  });

  it('is refused when it was damaged on the way', async () => {
    const { hash } = await library.put(newPsd());
    library.blobs.set(hash, newPsd());
    expect(await sync.run('link')).toMatchObject({ kind: 'failed' });
    expect(file.bytes).toBe(first);
  });

  it.each([
    ['write', 'There is not enough space on this computer.'],
    ['close', 'Another program is using the file. It will be tried again.'],
  ] as const)('leaves the old file alone when it fails at: %s', async (step, message) => {
    const next = newPsd();
    await library.put(next);
    file.failNextWrite = step;
    expect(await sync.run('link')).toEqual({ kind: 'failed', message });
    expect(file.bytes).toBe(first);
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
  });

  describe('that was being written when the page was closed', () => {
    const crash = async () => {
      const next = newPsd();
      await library.put(next);
      file.failNextWrite = 'crash';
      void sync.run('link');
      await expect.poll(async () => (await link()).writing).toBeDefined();
      await new Promise((resolve) => setTimeout(resolve, 20));
      // The next page starts from what is stored.
      sync = openSync();
      return next;
    };

    it('is written again', async () => {
      const next = await crash();
      expect(file.bytes).toBe(first);
      expect(await sync.run('link')).toEqual({ kind: 'synced' });
      await isInStep(next);
      expect(library.saves).toEqual([]);
    });

    it('is recognized when the exchange was done already', async () => {
      const next = await crash();
      file.put(next);
      expect(await sync.run('link')).toEqual({ kind: 'synced' });
      expect(library.saves).toEqual([]);
      expect((await link()).older).toEqual([await sha256(first)]);
    });

    it('leaves a save from after that to a closer look', async () => {
      await crash();
      file.put(newPsd());
      library.comesFromOlder = true;
      expect(await sync.run('link')).toEqual({ kind: 'conflict' });
      expect(library.saves[0]!.older).toEqual([await sha256(first)]);
    });
  });
});

describe('two people', () => {
  it('get both versions when they save at the same time, and the person here decides', async () => {
    const [mine, theirs] = [newPsd(), newPsd()];
    file.put(mine);
    await library.put(theirs);
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(events).toMatchObject([{ kind: 'conflict' }]);
    expect(file.bytes).toBe(mine);
    expect(library.head).toBe(await sha256(theirs));
    await sync.run('link');
    expect(library.versions).toHaveLength(3);

    await sync.resolve('link', 'mine', library.head);
    expect(states.at(-1)).toEqual({ kind: 'synced' });
    await isInStep(mine);
  });

  it('can take the version of the library, and the other one stays in the history', async () => {
    const [mine, theirs] = [newPsd(), newPsd()];
    file.put(mine);
    await library.put(theirs);
    await change({ receives: false });
    await sync.run('link');
    await sync.resolve('link', 'library', library.head);
    await isInStep(theirs);
    expect(library.versions.some(({ hash }) => library.blobs.get(hash) && hash)).toBe(true);
    // Photoshop may still have either of them open.
    expect((await link()).older).toEqual([await sha256(mine)]);
  });

  it('do not lose a version that arrives while one of them decides', async () => {
    file.put(newPsd());
    await library.put(newPsd());
    await sync.run('link');
    const seen = library.head;
    await library.put(newPsd());
    await expect(sync.resolve('link', 'mine', seen)).rejects.toMatchObject({ code: 'changed' });
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
  });

  it('keep every further save while the question is open', async () => {
    await library.put(newPsd());
    file.put(newPsd());
    await sync.run('link');
    file.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(library.versions.filter(({ isConflict }) => isConflict)).toHaveLength(2);
  });
});

describe('a version that was deleted while this computer was off', () => {
  it('is replaced by the current one and never sent again', async () => {
    const next = newPsd();
    await library.put(next);
    library.delete(await sha256(first));
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
    expect(library.saves).toEqual([]);
    expect(events).toMatchObject([{ kind: 'updated' }]);
  });

  it('is found as the same file when it is linked once more', async () => {
    const next = newPsd();
    await library.put(next);
    library.delete(await sha256(first));
    await change({ synced: null, seen: undefined });
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
    expect(library.saves).toEqual([]);
  });

  it('keeps what was saved in it here', async () => {
    const [mine, next] = [newPsd(), newPsd()];
    await library.put(next);
    library.delete(await sha256(first));
    file.put(mine);
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(file.bytes).toBe(mine);
    expect(library.head).toBe(await sha256(next));
    expect(library.versions.at(-1)).toMatchObject({ isConflict: true, hash: await sha256(mine) });
  });

  describe('and was the other side of an open question', () => {
    const asked = async () => {
      const [mine, theirs] = [newPsd(), newPsd()];
      file.put(mine);
      await library.put(theirs);
      await sync.run('link');
      library.delete(await sha256(mine));
      expect(await sync.run('link')).toEqual({ kind: 'conflict' });
      expect(file.bytes).toBe(mine);
      return { mine, theirs };
    };

    it('can be sent again', async () => {
      const { mine } = await asked();
      await sync.resolve('link', 'mine', library.head);
      expect(states.at(-1)).toEqual({ kind: 'synced' });
      await isInStep(mine);
      expect(library.versions.at(-1)).toMatchObject({ isConflict: false });
    });

    it('goes when the person wants the one of the library', async () => {
      const { theirs } = await asked();
      await sync.resolve('link', 'library', library.head);
      await isInStep(theirs);
    });

    it('is kept once more when the library has changed since', async () => {
      const { mine } = await asked();
      const seen = library.head;
      await library.put(newPsd());
      await sync.resolve('link', 'mine', seen);
      expect(states.at(-1)).toEqual({ kind: 'conflict' });
      expect(file.bytes).toBe(mine);
      expect(library.versions.at(-1)).toMatchObject({ isConflict: true, hash: await sha256(mine) });
    });
  });
});

describe('Photoshop with an old version still open', () => {
  it('is reported with every version the app has written over', async () => {
    for (let count = 0; count < 2; count += 1) {
      await library.put(newPsd());
      await sync.run('link');
    }
    const hashes = library.versions.map(({ hash }) => hash);
    library.comesFromOlder = true;
    const stale = newPsd();
    file.put(stale);
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(library.saves).toMatchObject([{ base: hashes[2], older: [hashes[0], hashes[1]] }]);
    expect(file.bytes).toBe(stale);
    expect(library.head).toBe(hashes[2]);
  });

  it('is no question any more after a save the library accepted', async () => {
    await library.put(newPsd());
    await sync.run('link');
    file.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    file.put(newPsd());
    await sync.run('link');
    expect(library.saves.map(({ older }) => older.length)).toEqual([1, 0]);
  });
});

describe('a file that cannot be reached', () => {
  it('waits for the permission after the browser was closed', async () => {
    file.permission = { read: 'prompt', readwrite: 'prompt' };
    file.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'disconnected', reason: 'permission' });
    file.permission = { read: 'granted', readwrite: 'granted' };
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    expect(library.versions).toHaveLength(2);
  });

  it('keeps its link when it was renamed or deleted, and goes on when it is back', async () => {
    file.remove();
    expect(await sync.run('link')).toEqual({ kind: 'disconnected', reason: 'missing' });
    await library.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'disconnected', reason: 'missing' });
    file.put(first);
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
  });

  it('is left alone when it was deleted in the library', async () => {
    library.isDeleted = true;
    file.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'disconnected', reason: 'gone' });
    expect(library.saves).toEqual([]);
  });
});

describe('a file that is linked for the first time', () => {
  it('is in step when it is the current version', async () => {
    await change({ synced: null });
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    expect(library.saves).toEqual([]);
  });

  it('is updated when it is an earlier version', async () => {
    await change({ synced: null });
    const next = newPsd();
    await library.put(next);
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(next);
  });

  it('is kept next to the current version when nobody knows it', async () => {
    await change({ synced: null });
    const other = newPsd();
    file.put(other);
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(file.bytes).toBe(other);
    expect(library.head).toBe(await sha256(first));
  });

  it('gets its content when the app has just made it', async () => {
    file = new TestFile('new.psd', clock, new Uint8Array(0));
    const empty = await sha256(new Uint8Array(0));
    await change({ handle: file, synced: empty, receives: false });
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(first);
    expect(await link()).toMatchObject({ older: [] });
    expect(events).toEqual([]);
  });

  it('never empties the library when a file is suddenly empty', async () => {
    file.put(new Uint8Array(0));
    await sync.run('link');
    expect(library.head).toBe(await sha256(first));
    expect(library.saves).toEqual([]);
  });
});

describe('a role that may not change the library', () => {
  const demote = () => {
    isAllowed = false;
    library.isWritable = false;
  };
  const promote = () => {
    isAllowed = true;
    library.isWritable = true;
  };

  it('neither sends what is saved here nor writes what is new there', async () => {
    await sync.run('link');
    demote();
    library.asked.length = 0;
    const [mine, theirs] = [newPsd(), newPsd()];
    await library.put(theirs);
    expect(await sync.run('link', { force: true })).toEqual({ kind: 'paused' });
    expect(file.bytes).toBe(first);
    file.put(mine);
    expect(await sync.run('link', { force: true })).toEqual({ kind: 'paused' });
    expect(file.bytes).toBe(mine);
    expect([file.writes, library.saves, library.asked]).toEqual([0, [], []]);
    expect(events).toEqual([]);

    // Now both have something new, and as always the person chooses.
    promote();
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    expect(file.bytes).toBe(mine);
    expect(library.head).toBe(await sha256(theirs));
    expect(library.versions.at(-1)).toMatchObject({ hash: await sha256(mine), isConflict: true });
  });

  it('goes on where it was when nothing else happened', async () => {
    await sync.run('link');
    demote();
    const mine = newPsd();
    file.put(mine);
    await sync.run('link');
    promote();
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(mine);
    demote();
    const theirs = newPsd();
    await library.put(theirs);
    await sync.run('link');
    promote();
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    await isInStep(theirs);
  });

  it('believes the server when the page does not know yet', async () => {
    library.isWritable = false;
    await library.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'paused' });
    file.put(newPsd());
    expect(await sync.run('link')).toEqual({ kind: 'paused' });
    expect([file.writes, library.saves]).toEqual([0, []]);
  });

  it('leaves the file as it is when the role changes while a new version is on its way', async () => {
    await sync.run('link');
    await library.put(newPsd());
    const fetchVersion = library.fetchVersion.bind(library);
    library.fetchVersion = async (...asked) => {
      demote();
      return fetchVersion(...asked);
    };
    expect(await sync.run('link')).toEqual({ kind: 'paused' });
    library.fetchVersion = fetchVersion;
    promote();
    file.beforeClose = demote;
    expect(await sync.run('link')).toEqual({ kind: 'paused' });
    expect(file.bytes).toBe(first);
    expect(file.writes).toBe(0);
    file.beforeClose = undefined;
    promote();
    expect(await sync.run('link')).toEqual({ kind: 'synced' });
    expect(file.writes).toBe(1);
  });

  it('keeps what is saved here when the role changes while it is sent', async () => {
    await sync.run('link');
    const mine = newPsd();
    file.put(mine);
    const save = library.save.bind(library);
    library.save = async (...asked) => {
      demote();
      return save(...asked);
    };
    expect(await sync.run('link')).toEqual({ kind: 'paused' });
    expect(library.head).toBe(await sha256(first));
    expect(file.bytes).toBe(mine);
  });

  it('does not solve a conflict, and offers it again later', async () => {
    await sync.run('link');
    const [mine, theirs] = [newPsd(), newPsd()];
    file.put(mine);
    await library.put(theirs);
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    demote();
    for (const choice of ['library', 'mine'] as const)
      await sync.resolve('link', choice, library.head);
    expect(states.at(-1)).toEqual({ kind: 'paused' });
    expect(file.bytes).toBe(mine);
    expect(library.head).toBe(await sha256(theirs));
    promote();
    expect(await sync.run('link')).toEqual({ kind: 'conflict' });
    await sync.resolve('link', 'library', library.head);
    await isInStep(theirs);
  });
});
