import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../app/api.js';
import type { UploadOptions } from '../../app/blobs.js';
import type { LocalFile } from '../psd-sync/local-files.js';
import { Uploads, type Upload } from './uploads.js';

const psd = (name: string, start = '8BPS') => new File([start, 'content'], name);

type Sending = { file: File; options: UploadOptions; finish: () => void; fail: (e: Error) => void };

function setUp({ taken = [] as string[], maxBytes = 1000 } = {}) {
  const sending: Sending[] = [];
  const add = vi.fn().mockResolvedValue({ id: 'psd' });
  const added = vi.fn();
  const uploads = new Uploads({
    open: async () => ({ maxBytes, psds: taken.map((name) => ({ name })) }),
    store: (file, options) =>
      new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () =>
          reject(new DOMException('cancelled', 'AbortError')),
        );
        const finish = () => resolve({ hash: `hash of ${file.name}`, size: file.size, type: '' });
        sending.push({ file, options, finish, fail: reject });
      }),
    add,
    added,
  });
  const states = () => uploads.value.map(({ status }) => status);
  const upload = (index: number): Upload => uploads.value[index]!;
  return { uploads, sending, add, added, states, upload };
}

describe('uploading files', () => {
  it('sends two at a time and starts the next one when one is done', async () => {
    const { uploads, sending, states, add } = setUp();
    uploads.add([psd('a.psd'), psd('b.psd'), psd('c.psd')], 'folder');
    await vi.waitFor(() => expect(sending).toHaveLength(2));
    expect(states()).toEqual(['uploading', 'uploading', 'waiting']);
    sending[0]!.finish();
    await vi.waitFor(() => expect(sending).toHaveLength(3));
    expect(states()).toEqual(['done', 'uploading', 'uploading']);
    expect(add).toHaveBeenCalledWith('folder', { name: 'a.psd', hash: 'hash of a.psd' });
    expect(uploads.isActive).toBe(true);
  });

  it('links files to where they came from, with what they contain now', async () => {
    const { uploads, sending, added, states } = setUp();
    const newest = psd('a.psd', '8BPSnewest');
    const handle = { getFile: async () => newest } as unknown as LocalFile;
    uploads.add([{ file: psd('a.psd'), handle }, { file: psd('b.psd') }], 'folder');
    await vi.waitFor(() => expect(sending).toHaveLength(2));
    expect(sending.find(({ file }) => file.name === 'a.psd')!.file).toBe(newest);
    for (const { finish } of sending) finish();
    await vi.waitFor(() => expect(states()).toEqual(['done', 'done']));
    expect(added.mock.calls).toEqual([[{ id: 'psd' }, handle, 'hash of a.psd']]);
  });

  it('reports the progress of each file', async () => {
    const { uploads, sending, upload } = setUp();
    uploads.add([psd('a.psd'), psd('b.psd')], 'folder');
    await vi.waitFor(() => expect(sending).toHaveLength(2));
    sending[1]!.options.onProgress?.(0.4);
    expect([upload(0).progress, upload(1).progress]).toEqual([0, 0.4]);
  });

  it('stops a file that is cancelled and can send it again', async () => {
    const { uploads, sending, states, upload, add } = setUp();
    uploads.add([psd('a.psd')], 'folder');
    await vi.waitFor(() => expect(sending).toHaveLength(1));
    uploads.cancel(upload(0).id);
    expect(sending[0]!.options.signal?.aborted).toBe(true);
    sending[0]!.options.onProgress?.(0.9);
    expect(upload(0)).toMatchObject({ status: 'cancelled', progress: 0 });
    await vi.waitFor(() => {
      uploads.retry(upload(0).id);
      expect(sending).toHaveLength(2);
    });
    sending[1]!.finish();
    await vi.waitFor(() => expect(states()).toEqual(['done']));
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('goes on with the others when one fails, and says why', async () => {
    const { uploads, sending, upload, states } = setUp();
    uploads.add([psd('a.psd'), psd('b.psd'), psd('c.psd')], 'folder');
    await vi.waitFor(() => expect(sending).toHaveLength(2));
    sending[0]!.fail(new ApiError(507, 'full', 'The disk of the server is full.'));
    await vi.waitFor(() => expect(sending).toHaveLength(3));
    expect(upload(0)).toMatchObject({ status: 'failed', error: 'The disk of the server is full.' });
    expect(states()).toEqual(['failed', 'uploading', 'uploading']);
  });

  it('asks before it sends a file whose name is in use', async () => {
    // The same name, with the accents stored in another way.
    const { uploads, sending, states, upload, add } = setUp({ taken: ['Màn chờ.psd'] });
    uploads.add([psd('Màn chờ.psd'.normalize('NFD')), psd('new.psd')], 'folder');
    await vi.waitFor(() => expect(states()).toEqual(['conflict', 'uploading']));
    expect(sending).toHaveLength(1);
    uploads.resolve(upload(0).id, 'replace');
    await vi.waitFor(() => expect(sending).toHaveLength(2));
    sending[1]!.finish();
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]![1]).toMatchObject({ onConflict: 'replace' });
  });

  it('gives one answer to all files that wait for one', async () => {
    const { uploads, states, upload } = setUp({ taken: ['a.psd', 'b.psd', 'c.psd'] });
    uploads.add([psd('a.psd'), psd('b.psd'), psd('c.psd')], 'folder');
    await vi.waitFor(() => expect(states()).toEqual(['conflict', 'conflict', 'conflict']));
    uploads.resolve(upload(0).id, 'skip');
    expect(states()).toEqual(['cancelled', 'conflict', 'conflict']);
    uploads.resolve(upload(1).id, 'keep-both', true);
    await vi.waitFor(() => expect(states()).toEqual(['cancelled', 'uploading', 'uploading']));
  });

  it('asks when somebody else took the name in the meantime', async () => {
    const { uploads, sending, states, add } = setUp();
    add.mockRejectedValueOnce(new ApiError(409, 'name_taken', 'taken'));
    uploads.add([psd('a.psd')], 'folder');
    await vi.waitFor(() => expect(sending).toHaveLength(1));
    sending[0]!.finish();
    await vi.waitFor(() => expect(states()).toEqual(['conflict']));
  });

  it('refuses other kinds of files and files that are too large without sending them', async () => {
    const { uploads, sending, upload, states } = setUp({ maxBytes: 20 });
    uploads.add([psd('photo.psd', 'JFIF'), psd('huge.psd', `8BPS${'x'.repeat(30)}`)], 'folder');
    await vi.waitFor(() => expect(states()).toEqual(['failed', 'failed']));
    expect(upload(0).error).toBe('Only PSD and PSB files can be added.');
    expect(upload(1).error).toBe('Files can have up to 20 B.');
    expect(sending).toHaveLength(0);
    uploads.clear();
    expect(uploads.value).toEqual([]);
  });
});
