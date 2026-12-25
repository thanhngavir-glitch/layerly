import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { CreateMultipartUploadCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  collect,
  eachOf,
  LocalStorage,
  readAll,
  S3Storage,
  StorageError,
  type ObjectStorage,
} from '../storage/index.js';
import { parseRange } from '../storage/send-object.js';
import type { S3StorageOptions } from '../storage/s3.js';
import { credentials, hasMinio, Network, openTestBucket, type TestBucket } from './test-storage.js';

const MB = 1024 * 1024;
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
const temporary = (name = 'storage') => mkdtempSync(join(tmpdir(), `design-studio-${name}-`));
const text = async (storage: ObjectStorage, key: string) =>
  (await readAll(storage, key))?.toString();
const keysOf = async (storage: ObjectStorage, prefix: string) => {
  const keys: string[] = [];
  for await (const { key } of storage.list(prefix)) keys.push(key);
  return keys.sort();
};
async function* breakingAfter(bytes: number) {
  for (let sent = 0; sent < bytes; sent += MB) yield randomBytes(MB);
  throw new Error('The sender went away');
}

/** What everything that keeps files has to do. */
function contract(open: () => Promise<ObjectStorage>) {
  let storage: ObjectStorage;
  let folder: string;
  beforeAll(async () => {
    storage = await open();
  });
  beforeEach(() => {
    folder = `derived/psd/${sha256(randomBytes(8))}`;
  });

  it('is ready to be used', () => storage.check());

  it('gives back what was written, whole or in part', async () => {
    const content = randomBytes(300_000);
    await storage.write(`${folder}/a.bin`, content);
    await storage.write(
      `${folder}/b.bin`,
      Readable.from([content.subarray(0, 10), content.subarray(10)]),
    );
    for (const name of ['a.bin', 'b.bin']) {
      const key = `${folder}/${name}`;
      expect((await readAll(storage, key))!.equals(content)).toBe(true);
      const part = await storage.read(key, { start: 100, end: 199 });
      expect(part!.size).toBe(300_000);
      expect((await collect(part!.stream)).equals(content.subarray(100, 200))).toBe(true);
      expect(await storage.head(key)).toMatchObject({ size: 300_000 });
    }
    const { modifiedAt } = (await storage.head(`${folder}/a.bin`))!;
    expect(Math.abs(Date.now() - modifiedAt.getTime())).toBeLessThan(60_000);
  });

  it('says that something is not there, which is no failure', async () => {
    const key = `${folder}/nothing`;
    expect(await storage.read(key)).toBeUndefined();
    expect(await storage.read(key, { start: 0, end: 9 })).toBeUndefined();
    expect(await storage.head(key)).toBeUndefined();
    expect(await storage.head(key, true)).toBeUndefined();
    await storage.remove(key);
    await storage.removeFolder(folder);
    expect(await keysOf(storage, `${folder}/`)).toEqual([]);
    expect(await storage.checkout(folder, ['nothing'])).toBeUndefined();
  });

  it('replaces an object as a whole, also when several write at once', async () => {
    const key = `${folder}/state`;
    await storage.write(key, Buffer.from('old'));
    expect(await text(storage, key)).toBe('old');
    const versions = ['one', 'two', 'three'].map((word) => word.repeat(50_000));
    await Promise.all(versions.map((version) => storage.write(key, Buffer.from(version))));
    expect(versions).toContain(await text(storage, key));
    await storage.write(key, Buffer.from('new'));
    expect(await text(storage, key)).toBe('new');
  });

  it('keeps an empty object', async () => {
    await storage.write(`${folder}/empty`, new Uint8Array());
    expect(await text(storage, `${folder}/empty`)).toBe('');
    expect(await storage.head(`${folder}/empty`)).toMatchObject({ size: 0 });
    const { size, stream } = (await storage.read(`${folder}/empty`, { start: 0, end: 31 }))!;
    expect([size, await collect(stream)]).toEqual([0, Buffer.alloc(0)]);
  });

  it('takes over a finished file, large ones too', { timeout: 30_000 }, async () => {
    const content = randomBytes(40 * MB);
    const file = join(temporary(), 'draft');
    writeFileSync(file, content);
    // The local one can only move files inside its own volume, as the server does.
    await storage.adopt(`${folder}/large.bin`, file);
    expect(existsSync(file)).toBe(false);
    expect(sha256((await readAll(storage, `${folder}/large.bin`))!)).toBe(sha256(content));
    const end = await storage.read(`${folder}/large.bin`, { start: 40 * MB - 5, end: 40 * MB - 1 });
    expect((await collect(end!.stream)).equals(content.subarray(-5))).toBe(true);
  });

  it('shows nothing of an object whose content did not arrive', { timeout: 30_000 }, async () => {
    for (const bytes of [2 * MB, 50 * MB])
      await expect(storage.write(`${folder}/part`, breakingAfter(bytes))).rejects.toThrow();
    expect(await storage.head(`${folder}/part`)).toBeUndefined();
    expect(await keysOf(storage, folder)).toEqual([]);
    // What was there before stays.
    await storage.write(`${folder}/part`, Buffer.from('before'));
    await expect(storage.write(`${folder}/part`, breakingAfter(2 * MB))).rejects.toThrow();
    expect(await text(storage, `${folder}/part`)).toBe('before');
  });

  it('lists and removes by folder, and leaves the neighbours alone', async () => {
    const names = ['pictures/a.png', 'pictures/b.png', 'preview.webp'];
    for (const name of names) await storage.write(`${folder}/${name}`, Buffer.from(name));
    await storage.write(`${folder}0/other`, Buffer.from('other'));
    expect(await keysOf(storage, `${folder}/`)).toEqual(names.map((name) => `${folder}/${name}`));
    expect(await keysOf(storage, `${folder}/pictures/b`)).toEqual([`${folder}/pictures/b.png`]);
    await storage.remove(`${folder}/pictures/a.png`);
    expect(await storage.head(`${folder}/pictures/a.png`, true)).toBeUndefined();
    await storage.removeFolder(folder);
    expect(await keysOf(storage, `${folder}/`)).toEqual([]);
    expect(await text(storage, `${folder}0/other`)).toBe('other');
  });

  it('hands out files for programs that need them', async () => {
    const names = ['manifest.json', 'pictures/a.png'];
    for (const name of names) await storage.write(`${folder}/${name}`, Buffer.from(name));
    const files = (await storage.checkout(folder, names))!;
    for (const name of names) expect(readFileSync(join(files.path, name), 'utf8')).toBe(name);
    await files.release();
    expect(await text(storage, `${folder}/manifest.json`)).toBe('manifest.json');
    expect(await storage.checkout(folder, [...names, 'missing'])).toBeUndefined();
  });

  it('never leaves its place', async () => {
    for (const key of [
      '../secret',
      'blobs/../../secret',
      '/etc/hosts',
      'blobs//x',
      '',
      'a/.',
      '.x',
    ]) {
      await expect(storage.read(key), key).rejects.toThrow('not a valid storage key');
      await expect(storage.write(key, Buffer.from('x')), key).rejects.toThrow('not a valid');
    }
  });
}

describe('the data folder', () => {
  const root = temporary('local');
  contract(async () => new LocalStorage(root));

  it('keeps every object as a file under its key', async () => {
    const storage = new LocalStorage(root);
    await storage.write('blobs/abc', Buffer.from('content'));
    expect(readFileSync(join(root, 'blobs/abc'), 'utf8')).toBe('content');
    expect(storage.address('blobs/abc')).toBe(join(root, 'blobs/abc'));
    expect(readdirSync(join(root, 'blobs'))).toEqual(['abc']);
  });

  it('tells a folder that cannot be used from a file that is not there', async () => {
    const storage = new LocalStorage(root);
    // A folder where a file should be stands for a disk with problems.
    await storage.write('blobs/folder/file', Buffer.from('x'));
    await expect(storage.remove('blobs/folder')).rejects.toThrow(StorageError);
  });
});

describe.skipIf(!hasMinio)('S3', () => {
  let bucket: TestBucket;
  let network: Network;
  const open = (more: Partial<S3StorageOptions> = {}) =>
    new S3Storage({ ...bucket.settings, workDir: temporary('s3'), cacheBytes: 100 * MB, ...more });
  beforeAll(async () => {
    bucket = await openTestBucket();
    network = new Network();
  });
  afterAll(async () => {
    await network?.close();
    await bucket?.remove();
  });

  describe('with copies on this computer', () => contract(async () => open()));
  describe('without copies', () => contract(async () => open({ cacheBytes: 0 })));

  it('stays in its folder of the bucket', async () => {
    await open({ prefix: 'one/' }).write('blobs/a', Buffer.from('a'));
    expect(await keysOf(open({ prefix: 'two/' }), 'blobs/')).toEqual([]);
    expect(await bucket.keys()).toContain('one/blobs/a');
  });

  it('lists more than one page', { timeout: 60_000 }, async () => {
    const storage = open({ prefix: 'many/' });
    const names = Array.from({ length: 1003 }, (_, index) => `blobs/${index}`);
    await eachOf(names, 32, (name) => storage.write(name, Buffer.from('x')));
    expect(await keysOf(storage, 'blobs/')).toEqual(names.sort());
  });

  describe('unfinished uploads', () => {
    it('are given up when something goes wrong', { timeout: 30_000 }, async () => {
      await expect(open().write('blobs/broken', breakingAfter(60 * MB))).rejects.toThrow();
      expect(await bucket.openUploads()).toEqual([]);
    });

    it('are given up later when the server was stopped in the middle', async () => {
      const { bucket: Bucket } = bucket.settings;
      for (const Key of ['app/blobs/lost', 'someone-else/file'])
        await bucket.client.send(new CreateMultipartUploadCommand({ Bucket, Key }));
      const storage = open();
      expect(await storage.abandonUploads(Date.now() - 3_600_000)).toBe(0);
      expect(await storage.abandonUploads(Date.now() + 1000)).toBe(1);
      expect(await bucket.openUploads()).toEqual(['someone-else/file']);
    });

    it('leave no files on this computer either', async () => {
      const workDir = temporary('s3');
      const before = open({ workDir });
      await before.write('blobs/kept', Buffer.from('x'));
      await before.checkout('blobs', ['kept']);
      expect(readdirSync(join(workDir, 'checkouts'))).toHaveLength(1);
      await sleep(5);
      await open({ workDir }).cleanUp();
      expect(readdirSync(join(workDir, 'checkouts'))).toEqual([]);
    });
  });

  describe('copies on this computer', () => {
    it('answer without the storage, also after a restart', async () => {
      const workDir = temporary('s3');
      const endpoint = await network.address;
      const storage = open({ workDir, endpoint, attempts: 1 });
      const file = join(workDir, 'draft');
      writeFileSync(file, 'uploaded');
      await storage.adopt('blobs/uploaded', file);
      await open().write('blobs/read', Buffer.from('read'));
      await text(storage, 'blobs/read');
      network.become('refusing');
      try {
        for (const each of [storage, open({ workDir, endpoint, attempts: 1 })]) {
          expect(await text(each, 'blobs/uploaded')).toBe('uploaded');
          expect(await text(each, 'blobs/read')).toBe('read');
          expect(await each.head('blobs/read', true)).toMatchObject({ size: 4 });
          // Whoever has to be sure does not get an answer from a copy.
          await expect(each.head('blobs/read')).rejects.toThrow(StorageError);
        }
      } finally {
        network.become('fine');
      }
    });

    it('never take more than their share of the disk', async () => {
      const workDir = temporary('s3');
      const storage = open({ workDir, cacheBytes: 3000 });
      const names = ['a', 'b', 'c', 'd'].map((name) => `size-${name}`);
      for (const name of names) await storage.write(`blobs/${name}`, randomBytes(1000));
      await storage.write('blobs/size-huge', randomBytes(5000));
      const read = async (name: string) => (await readAll(storage, `blobs/${name}`))!.length;
      const kept = () => {
        const [place] = readdirSync(join(workDir, 'cache'));
        return readdirSync(join(workDir, 'cache', place!, 'blobs')).sort();
      };
      for (const name of names.slice(0, 3)) await read(name);
      await read('size-a');
      await read('size-d');
      expect(kept()).toEqual(['size-a', 'size-c', 'size-d']);
      expect(await read('size-huge')).toBe(5000);
      expect(kept()).toEqual(['size-a', 'size-c', 'size-d']);
    });

    it('are gone together with the object, also when another process removes it', async () => {
      const workDir = temporary('s3');
      const [server, command] = [open({ workDir }), open({ workDir })];
      await server.write('blobs/purged', Buffer.from('x'));
      await text(server, 'blobs/purged');
      await command.remove('blobs/purged');
      expect(await text(server, 'blobs/purged')).toBeUndefined();
      expect(await server.head('blobs/purged', true)).toBeUndefined();
    });

    it('are not used for another bucket', async () => {
      const workDir = temporary('s3');
      const storage = open({ workDir });
      await storage.write('blobs/here', Buffer.from('x'));
      await text(storage, 'blobs/here');
      expect(
        await open({ workDir, prefix: 'elsewhere/' }).head('blobs/here', true),
      ).toBeUndefined();
    });
  });

  describe('when the storage has problems', () => {
    it.each(['refusing', 'failing', 'silent'] as const)(
      'a network that is %s is never taken for a missing file',
      async (weather) => {
        const endpoint = await network.address;
        const storage = open({ endpoint, attempts: 2, timeoutMs: 500, cacheBytes: 0 });
        await storage.write('blobs/there', Buffer.from('there'));
        network.become(weather);
        try {
          for (const work of [
            () => storage.read('blobs/there'),
            () => storage.head('blobs/there'),
            () => storage.write('blobs/new', Buffer.from('new')),
            () => storage.remove('blobs/there'),
            () => keysOf(storage, 'blobs/'),
            () => storage.checkout('blobs', ['there']),
            () => storage.check(),
          ])
            await expect(work()).rejects.toThrow(StorageError);
        } finally {
          network.become('fine');
        }
        expect(await text(storage, 'blobs/there')).toBe('there');
        expect(await storage.head('blobs/new')).toBeUndefined();
      },
      30_000,
    );

    it.each(['cutting', 'stalling'] as const)(
      'a file from a %s network is an error and leaves no copy',
      async (weather) => {
        const storage = open({ endpoint: await network.address, attempts: 1, timeoutMs: 500 });
        const content = randomBytes(MB);
        await open().write('blobs/cut', content);
        network.become(weather);
        await expect(readAll(storage, 'blobs/cut')).rejects.toThrow(StorageError);
        await expect(storage.checkout('blobs', ['cut'])).rejects.toThrow(StorageError);
        network.become('fine');
        expect((await readAll(storage, 'blobs/cut'))!.equals(content)).toBe(true);
      },
    );

    it('content that changes on the way is refused', async () => {
      const { bucket: Bucket } = bucket.settings;
      const ContentMD5 = createHash('md5').update('something else').digest('base64');
      const put = new PutObjectCommand({ Bucket, Key: 'x', Body: Buffer.from('this'), ContentMD5 });
      await expect(bucket.client.send(put)).rejects.toMatchObject({ name: 'BadDigest' });
    });

    it('readers who go away do not hold connections', { timeout: 30_000 }, async () => {
      const storage = open({ cacheBytes: 0 });
      await storage.write('blobs/long', randomBytes(4 * MB));
      for (let count = 0; count < 300; count += 1) {
        const { stream } = (await storage.read('blobs/long'))!;
        // Some leave before the first byte, and some after it.
        if (count % 2) await new Promise((resolve) => stream.once('data', resolve));
        stream.destroy();
      }
      expect(await storage.head('blobs/long')).toMatchObject({ size: 4 * MB });
    });
  });

  it('explains wrong settings without repeating them', async () => {
    const secret = 'a-very-secret-value';
    const wrong: [Partial<S3StorageOptions>, RegExp][] = [
      [{ bucket: 'there-is-no-such-bucket' }, /S3_BUCKET does not exist/],
      [{ credentials: { accessKeyId: secret, secretAccessKey: secret } }, /S3_ACCESS_KEY_ID/],
      [{ credentials: { ...credentials, secretAccessKey: secret } }, /S3_SECRET_ACCESS_KEY/],
      [{ endpoint: 'http://127.0.0.1:9' }, /S3_ENDPOINT cannot be reached/],
    ];
    for (const [settings, reason] of wrong) {
      const error = await open({ attempts: 1, ...settings })
        .check()
        .then(
          () => undefined,
          (failure: Error) => failure,
        );
      expect(error).toBeInstanceOf(StorageError);
      expect(error!.message).toMatch(reason);
      const everything = `${error!.stack} ${JSON.stringify(error)} ${String(error!.cause)}`;
      for (const value of [secret, credentials.accessKeyId, credentials.secretAccessKey])
        expect(everything).not.toContain(value);
    }
  });
});

describe('asking for a part of a file', () => {
  it.each([
    ['bytes=0-9', { start: 0, end: 9 }],
    ['bytes=90-', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }],
    ['bytes=-500', { start: 0, end: 99 }],
    ['bytes=50-500', { start: 50, end: 99 }],
    ['bytes=100-', 'impossible'],
    ['bytes=-0', 'impossible'],
    ['bytes=9-5', undefined],
    ['bytes=0-1,5-6', undefined],
    ['bytes=-', undefined],
    ['lines=1-2', undefined],
  ])('%s', (header, range) => {
    expect(parseRange(header, 100)).toEqual(range);
  });
});
