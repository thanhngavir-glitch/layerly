import { mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MadeLayer } from '../../packages/engine/io/psd/src/samples.js';
import { makePsd } from '../../packages/engine/io/psd/src/samples.js';
import { Disk } from './disk.js';
import {
  BLUE,
  box,
  card,
  clickAt,
  downloaded,
  expect,
  expectReady,
  goTo,
  GREEN,
  layersAreDrawn,
  openFolder,
  RED,
  sha256,
  smallPsd,
  test as base,
  upload,
  WHITE,
  type Folder,
} from './psd.js';
import type { Person } from './app.js';

/** A document as Photoshop saves it: every layer has a number that stays the same. */
function drawing(places: Record<number, number>, seed = 0): Buffer {
  const layers = Object.entries(places).map(([id, left]): MadeLayer => {
    const color = [RED, GREEN, BLUE][Number(id) % 3];
    return box(`Layer ${id}`, left, 10, 40, 40, color, { id: Number(id) });
  });
  const paper = [255, 255, 255 - seed, 255] as const;
  return Buffer.from(makePsd(200, 60, layers, { composite: seed ? paper : WHITE }));
}

const test = base.extend<{ firstDisk: Disk; secondDisk: Disk }>({
  firstDisk: async ({ first }, use) => use(await Disk.of(first)),
  secondDisk: async ({ second }, use) => use(await Disk.of(second)),
});
const dialog = ({ page }: Person) => page.getByRole('dialog');
const press = (person: Person, name: string) =>
  dialog(person).getByRole('button', { name, exact: true }).click();
const chip = (person: Person, name = 'a.psd') => card(person, name).locator('.sync-chip');
const menu = async (person: Person, name: string, item: string) => {
  await card(person, name)
    .getByRole('button', { name: /More actions/ })
    .click();
  await person.page.getByRole('menuitem', { name: item, exact: true }).click();
};
/** Uploads a file with the button, which links it. */
async function uploadLinked(person: Person, disk: Disk, folder: Folder, content: Buffer) {
  await disk.save('Mine/a.psd', content);
  await openFolder(person, folder);
  await disk.pick('Mine/a.psd');
  await person.page.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(chip(person)).toHaveText('Synced');
  await person.page.getByRole('button', { name: 'Close uploads' }).click();
}
/** Gets a file for editing into a folder that is chosen the first time. */
async function editLinked(person: Person, disk: Disk, folder: Folder) {
  await openFolder(person, folder);
  await disk.pick('Work');
  await menu(person, 'a.psd', 'Edit in Photoshop');
  await press(person, 'Choose folder');
  await expect(dialog(person)).toContainText('Open it in Photoshop');
  await expect(dialog(person)).toContainText(`in Work › ${folder.name}`);
  await press(person, 'OK');
  return `Work/${folder.name}/a.psd`;
}
type Version = { number: number; hash: string; isConflict: boolean; isCurrent: boolean };
const psdOf = async ({ page }: Person, folder: Folder) => {
  const reply = await page.context().request.get(`/api/projects/${folder.id}/psds`);
  return (await reply.json()).psds[0] as { id: string; hash: string };
};
const versionsOf = async (person: Person, folder: Folder): Promise<Version[]> => {
  const { id } = await psdOf(person, folder);
  return (await person.page.context().request.get(`/api/psds/${id}/versions`)).json();
};
const headOf = async (person: Person, folder: Folder) => (await psdOf(person, folder)).hash;
const SLOW = { timeout: 25_000 };

test.describe('files on two computers', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium can link files');
  test.setTimeout(90_000);

  test('what one person saves in Photoshop arrives in the file of the other, byte for byte', async ({
    first,
    second,
    firstDisk,
    secondDisk,
    folder,
  }) => {
    const original = drawing({ 1: 0, 2: 50 });
    await uploadLinked(first, firstDisk, folder, original);
    const place = await editLinked(second, secondDisk, folder);
    expect(await secondDisk.hash(place)).toBe(sha256(original));
    await expect(card(first, 'a.psd')).toContainText('is editing');
    await expect(card(second, 'a.psd')).toContainText('You are editing');

    const edited = drawing({ 1: 0, 2: 70 });
    await secondDisk.save(place, edited);
    await expect.poll(() => firstDisk.hash('Mine/a.psd'), SLOW).toBe(sha256(edited));
    expect((await secondDisk.read(place)).equals(await firstDisk.read('Mine/a.psd'))).toBe(true);
    expect(await headOf(first, folder)).toBe(sha256(edited));
    await expect(first.page.locator('.toast')).toContainText('close it and open it again');
    await expect(chip(first)).toHaveText('Synced');
    await expect(chip(second)).toHaveText('Synced');

    // It goes the other way round as well, and nobody is asked anything.
    const further = drawing({ 1: 10, 2: 70 });
    await firstDisk.save('Mine/a.psd', further, 'in place');
    await expect.poll(() => secondDisk.hash(place), SLOW).toBe(sha256(further));
    const versions = await versionsOf(first, folder);
    expect(versions.map(({ hash }) => hash)).toEqual([further, edited, original].map(sha256));
    expect(versions.some(({ isConflict }) => isConflict)).toBe(false);

    await menu(second, 'a.psd', 'Done editing');
    await expect(card(first, 'a.psd').locator('.editing-note')).toHaveCount(0);
  });

  test('a save from a version that was still open is kept next to the new one', async ({
    first,
    second,
    firstDisk,
    secondDisk,
    folder,
  }) => {
    await uploadLinked(first, firstDisk, folder, drawing({ 1: 0, 2: 50 }));
    const place = await editLinked(second, secondDisk, folder);
    const edited = drawing({ 1: 0, 2: 70 });
    await secondDisk.save(place, edited);
    await expect.poll(() => firstDisk.hash('Mine/a.psd'), SLOW).toBe(sha256(edited));

    // Photoshop did not notice the new file and writes what it had open over it.
    const stale = drawing({ 1: 20, 2: 50 });
    await firstDisk.save('Mine/a.psd', stale);
    await expect(dialog(first)).toContainText('Two versions of a.psd', SLOW);
    await expect(dialog(first).getByRole('img')).toHaveCount(2);
    expect(await headOf(first, folder)).toBe(sha256(edited));
    expect(await firstDisk.hash('Mine/a.psd')).toBe(sha256(stale));

    await press(first, 'Use the library’s version');
    await expect.poll(() => firstDisk.hash('Mine/a.psd'), SLOW).toBe(sha256(edited));
    await expect(chip(first)).toHaveText('Synced');
    const versions = await versionsOf(first, folder);
    expect(versions[0]).toMatchObject({ hash: sha256(stale), isConflict: true, isCurrent: false });
    // The other person hears of it too, without loading the page again.
    await second.page.getByRole('button', { name: /^Notifications, / }).click();
    await expect(
      second.page.getByRole('menuitem', { name: /Two versions of a.psd/ }),
    ).toBeVisible();
  });

  test('two people who edit at the same time are warned, and nothing they save is lost', async ({
    first,
    second,
    firstDisk,
    secondDisk,
    folder,
  }) => {
    await uploadLinked(first, firstDisk, folder, drawing({ 1: 0, 2: 50 }));
    const place = await editLinked(second, secondDisk, folder);
    await menu(first, 'a.psd', 'Edit in Photoshop');
    await expect(dialog(first)).toContainText('is editing this file');
    await press(first, 'Edit anyway');
    await expect(dialog(first)).toContainText('Open it in Photoshop');
    await press(first, 'OK');
    await expect(card(second, 'a.psd').locator('.editing-note')).toContainText('You and');

    const [mine, theirs] = [drawing({ 1: 30, 2: 50 }), drawing({ 1: 0, 2: 90 })];
    await first.page.context().setOffline(true);
    first.expectedProblems.push(/ERR_INTERNET_DISCONNECTED/);
    await firstDisk.save('Mine/a.psd', mine);
    await expect(chip(first)).toHaveText('Not connected', SLOW);
    await secondDisk.save(place, theirs);
    await expect.poll(() => headOf(second, folder), SLOW).toBe(sha256(theirs));
    await first.page.context().setOffline(false);
    await expect(dialog(first)).toContainText('Two versions of a.psd', SLOW);
    await press(first, 'Use my version');
    await expect.poll(() => secondDisk.hash(place), SLOW).toBe(sha256(mine));
    const hashes = (await versionsOf(first, folder)).map(({ hash }) => hash);
    expect(hashes).toEqual(expect.arrayContaining([mine, theirs].map(sha256)));
  });

  test('a computer that was away catches up, and an old version comes back everywhere', async ({
    first,
    second,
    firstDisk,
    secondDisk,
    folder,
  }) => {
    const original = drawing({ 1: 0, 2: 50 });
    await uploadLinked(first, firstDisk, folder, original);
    const place = await editLinked(second, secondDisk, folder);
    const { page } = first;
    const url = page.url();
    await page.goto('about:blank');
    const edited = drawing({ 1: 0, 2: 70 });
    await secondDisk.save(place, edited, 'delete first');
    await expect.poll(() => headOf(second, folder), SLOW).toBe(sha256(edited));
    await page.goto(url);
    await expect.poll(() => firstDisk.hash('Mine/a.psd'), SLOW).toBe(sha256(edited));

    await menu(first, 'a.psd', 'Versions');
    const list = dialog(first).getByRole('list', { name: 'Versions' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(dialog(first).getByRole('img')).toHaveCount(2);
    const old = await downloaded(first, () => press(first, 'Download version 1'));
    expect(sha256(old.bytes)).toBe(sha256(original));
    await press(first, 'Restore version 1');
    await expect(list.getByRole('listitem')).toHaveCount(3);
    for (const [disk, path] of [
      [firstDisk, 'Mine/a.psd'],
      [secondDisk, place],
    ] as const)
      await expect.poll(() => disk.hash(path), SLOW).toBe(sha256(original));
  });

  test('a file is updated while somebody designs with its layers, and the design stays as it is', async ({
    first,
    second,
    firstDisk,
    secondDisk,
    folder,
  }) => {
    await uploadLinked(first, firstDisk, folder, drawing({ 1: 0, 2: 50 }));
    const place = await editLinked(second, secondDisk, folder);
    await menu(first, 'a.psd', 'Copy to a new design file');
    await first.isReady();
    await expect.poll(() => first.outline()).toEqual(['a']);
    const { page } = first;
    const look = async () => {
      await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 });
      await first.canvas.focus();
      await first.press('Shift+1');
      await expect(first.status).toHaveText('Saved');
      return first.canvas.screenshot();
    };
    await expect.poll(async () => (await look()).equals(await look())).toBe(true);
    const before = await look();

    const edited = drawing({ 1: 0, 2: 110, 3: 60 });
    await secondDisk.save(place, edited);
    await expect.poll(() => firstDisk.hash('Mine/a.psd'), SLOW).toBe(sha256(edited));
    await expect(page.locator('.toast')).toContainText('close it and open it again');
    expect((await look()).equals(before)).toBe(true);
    await page.reload();
    await first.isReady();
    await expect.poll(async () => (await look()).equals(before)).toBe(true);
  });

  test('an older version that somebody picks arrives on every computer', async ({
    first,
    second,
    firstDisk,
    secondDisk,
    folder,
  }) => {
    const [oldest, newest] = [drawing({ 1: 0, 2: 50 }), drawing({ 1: 30, 2: 50 })];
    await uploadLinked(first, firstDisk, folder, oldest);
    const place = await editLinked(second, secondDisk, folder);
    await secondDisk.save(place, newest);
    await expect.poll(() => firstDisk.hash('Mine/a.psd'), SLOW).toBe(sha256(newest));
    await menu(first, 'a.psd', 'Versions');
    await dialog(first).getByRole('button', { name: 'Version 1' }).first().click();
    await press(first, 'Pick this version');
    await first.page.getByRole('button', { name: 'Pick and delete 2 versions' }).click();
    for (const [disk, path] of [
      [firstDisk, 'Mine/a.psd'],
      [secondDisk, place],
    ] as const)
      await expect.poll(() => disk.hash(path), SLOW).toBe(sha256(oldest));
    expect(await versionsOf(first, folder)).toHaveLength(3);
  });

  test('several tabs send a save once, and another one goes on when the first is closed', async ({
    first,
    firstDisk,
    folder,
  }) => {
    await uploadLinked(first, firstDisk, folder, drawing({ 1: 0 }));
    const other = await first.page.context().newPage();
    await other.goto(first.page.url());
    const edited = drawing({ 1: 20 });
    await firstDisk.save('Mine/a.psd', edited);
    await expect.poll(() => headOf(first, folder), SLOW).toBe(sha256(edited));
    await expect(other.locator('.sync-chip')).toHaveText('Synced', SLOW);
    expect(await versionsOf(first, folder)).toHaveLength(2);

    const last = drawing({ 1: 40 });
    await firstDisk.save('Mine/a.psd', last);
    await first.page.goto('about:blank');
    await expect
      .poll(async () => {
        const reply = await other.request.get(`/api/projects/${folder.id}/psds`);
        return (await reply.json()).psds[0].hash;
      }, SLOW)
      .toBe(sha256(last));
    await other.close();
  });

  test('files of a linked folder follow the library, also new ones', async ({
    first,
    firstDisk,
    folder,
  }) => {
    await firstDisk.save('Event/one.psd', drawing({ 1: 0 }));
    await openFolder(first, folder);
    await firstDisk.pick('Event');
    await first.page.getByRole('button', { name: 'Link a folder' }).click();
    const files = dialog(first).getByRole('list', { name: 'Linked files' });
    await expect(files.getByRole('listitem', { name: 'one.psd' })).toContainText('Synced', SLOW);
    await dialog(first).getByRole('button', { name: 'Close' }).click();
    await firstDisk.save('Event/two.psd', drawing({ 1: 5 }));
    await expectReady(first, 'one.psd');
    await expect(chip(first, 'two.psd')).toHaveText('Synced', { timeout: 40_000 });
  });

  test('files are found again at another address of the app', async ({
    first,
    firstDisk,
    folder,
    visit,
  }) => {
    const [original, edited] = [drawing({ 1: 0 }), drawing({ 1: 30 })];
    await uploadLinked(first, firstDisk, folder, original);
    const secure = Number(new URL(first.page.url()).port) + 1;
    const again = await visit({ path: `https://localhost:${secure}/?as=1` });
    await expect(again.page.getByRole('button', { name: 'Create' })).toBeVisible();
    const disk = await Disk.of(again);
    await disk.save('Copies/renamed.psd', original);
    await disk.save('Copies/other.psd', drawing({ 9: 9 }));
    await firstDisk.save('Mine/a.psd', edited);
    await expect.poll(() => headOf(first, folder), SLOW).toBe(sha256(edited));

    await again.page.getByRole('button', { name: 'Files on this computer' }).click();
    await expect(dialog(again)).toContainText('you linked before');
    await press(again, 'Reconnect');
    await disk.pick('Copies');
    await press(again, 'Choose folder');
    await expect(dialog(again)).toContainText('1 file connected.', SLOW);
    await expect(dialog(again)).toContainText('other.psd');
    await expect.poll(() => disk.hash('Copies/renamed.psd'), SLOW).toBe(sha256(edited));
  });
});

test.describe('files on a computer and what people may do', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium can link files');
  test.setTimeout(90_000);

  test('comments leave the file, its versions and every linked computer alone', async ({
    first,
    second,
    firstDisk,
    folder,
  }) => {
    await uploadLinked(first, firstDisk, folder, drawing({ 1: 0 }));
    // The picture of a new file makes the app look at the files once more.
    await expect(card(first, 'a.psd').locator('img')).toBeVisible(SLOW);
    const { page } = first;
    const changedAt = () =>
      page.evaluate(async () => {
        const { folder: place, last } = await (window as any).enter('Mine/a.psd');
        return (await (await place.getFileHandle(last)).getFile()).lastModified as number;
      });
    const look = async () => ({
      psd: await psdOf(first, folder),
      versions: await versionsOf(first, folder),
      disk: await firstDisk.hash('Mine/a.psd'),
      changedAt: await changedAt(),
    });
    const before = await look();
    const requests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      const isAboutFiles = /\/(original|links|blobs|versions)$/.test(pathname);
      if (request.method() !== 'GET' || isAboutFiles) requests.push(pathname);
    });

    const { request } = second.page.context();
    const version = (await versionsOf(second, folder))[0] as Version & { id: string };
    const comments = `/api/psds/${before.psd.id}/comments`;
    const started = await request.post(
      `/api/psds/${before.psd.id}/versions/${version.id}/comments`,
      { data: { body: 'Here', mentions: [], x: 0.2, y: 0.4 } },
    );
    const { id } = await started.json();
    await expect(card(first, 'a.psd').locator('.comment-count')).toHaveText('1 unresolved');
    await request.post(`${comments}/${id}/replies`, { data: { body: 'More', mentions: [] } });
    await request.patch(`${comments}/${id}`, { data: { resolved: true } });
    await expect(card(first, 'a.psd').locator('.comment-count')).toHaveCount(0);
    await request.delete(`${comments}/${id}`);
    // Longer than the time after which the app looks at files by itself.
    await page.waitForTimeout(5000);
    expect(requests).toEqual([]);
    expect(await look()).toEqual(before);
    await expect(chip(first)).toHaveText('Synced');

    // The same with the file open, where people comment from now on.
    await card(first, 'a.psd').dblclick();
    await layersAreDrawn(first);
    await page.waitForTimeout(1000);
    requests.length = 0;
    await first.press('c');
    await clickAt(first, 200, 150);
    await page.getByRole('textbox', { name: 'Add a comment' }).fill('Right here');
    await first.press('Enter');
    const thread = page.getByRole('dialog', { name: 'Comment thread' });
    await expect(thread).toContainText('Right here');
    await thread.getByRole('textbox', { name: 'Reply' }).fill('And there');
    await first.press('Enter');
    await expect(thread).toContainText('And there');
    await thread.getByRole('button', { name: 'Resolve thread' }).click();
    await expect(page.locator('.pin.is-resolved')).toHaveCount(1);
    await page.locator('.pin.is-resolved').click();
    await thread.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Delete thread…' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('.pin')).toHaveCount(0);
    await page.waitForTimeout(5000);
    const about = new RegExp(`^/api/psds/${before.psd.id}/(versions/[^/]+/)?comments(/|$)`);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.filter((path) => !about.test(path) && !path.endsWith('/notices/read'))).toEqual(
      [],
    );
    expect(await look()).toEqual(before);
  });

  test('a file stays as it is in both directions while its owner may not save to the library', async ({
    first,
    second,
    folder,
    visit,
  }) => {
    const artist = await visit({ signInAs: 5 });
    // What was on its way when the role changed is refused.
    artist.expectedProblems.push(/403 \(Forbidden\) \(\S*\/api\/psds\/links\)/);
    const disk = await Disk.of(artist);
    const { request } = first.page.context();
    const people = (await (await request.get('/api/admin/users')).json()) as {
      id: string;
      email: string;
    }[];
    const { id } = people.find(({ email }) => email === 'demo5@example.com')!;
    const become = async (role: string) =>
      expect((await request.patch(`/api/admin/users/${id}`, { data: { role } })).ok()).toBe(true);
    try {
      await uploadLinked(artist, disk, folder, drawing({ 1: 0 }));
      await become('dev');
      await expect(chip(artist)).toHaveText('Paused');
      await expect(artist.page.locator('.toast')).toContainText('not synced any more');

      const theirs = drawing({ 1: 50 });
      await openFolder(second, folder);
      await upload(second, [{ name: 'a.psd', buffer: theirs }]);
      await second.page.getByRole('button', { name: 'Replace' }).click();
      await expect.poll(() => headOf(first, folder), SLOW).toBe(sha256(theirs));
      await artist.page.waitForTimeout(5000);
      expect(await disk.hash('Mine/a.psd')).toBe(sha256(drawing({ 1: 0 })));
      const mine = drawing({ 1: 90 });
      await disk.save('Mine/a.psd', mine);
      await artist.page.reload();
      await artist.page.waitForTimeout(5000);
      expect(await disk.hash('Mine/a.psd')).toBe(sha256(mine));
      expect(await versionsOf(first, folder)).toHaveLength(2);
      await expect(chip(artist)).toHaveText('Paused');
      await chip(artist).click();
      const files = dialog(artist).getByRole('list', { name: 'Linked files' });
      await expect(files).toContainText('It stays as it is.');
      await dialog(artist).getByRole('button', { name: 'Close' }).click();

      // With the right to save, the usual question about two versions comes up.
      await become('art');
      await expect(dialog(artist)).toContainText('Two versions of a.psd', SLOW);
      expect(await disk.hash('Mine/a.psd')).toBe(sha256(mine));
      await press(artist, 'Use my version');
      await expect.poll(() => headOf(first, folder), SLOW).toBe(sha256(mine));
      expect(await disk.hash('Mine/a.psd')).toBe(sha256(mine));
      await expect(chip(artist)).toHaveText('Synced');
    } finally {
      await become('art');
    }
  });
});

test.describe('a real file on the disk of this computer', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium can link files');
  test.setTimeout(120_000);
  let place = '';
  test.beforeEach(() => {
    place = mkdtempSync(join(tmpdir(), 'design-studio-disk-'));
  });
  test.afterEach(() => rmSync(place, { recursive: true, force: true }));

  /** Drops a file the way the system does it, so that the page gets access to the real one. */
  async function drop({ page }: Person, path: string): Promise<void> {
    const browser = await page.context().newCDPSession(page);
    const data = { items: [], files: [path], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
      await browser.send('Input.dispatchDragEvent', { type, x: 700, y: 500, data });
    await browser.detach();
  }
  const ways: Record<string, (path: string, bytes: Buffer) => Promise<void>> = {
    'to a temporary file that gets its name': async (path, bytes) => {
      writeFileSync(`${path}.tmp`, bytes);
      renameSync(`${path}.tmp`, path);
    },
    'after deleting it': async (path, bytes) => {
      writeFileSync(`${path}.tmp`, bytes);
      unlinkSync(path);
      await new Promise((resolve) => setTimeout(resolve, 700));
      renameSync(`${path}.tmp`, path);
    },
    'in parts': async (path, bytes) => {
      for (const share of [0.1, 0.5, 0.9, 1]) {
        writeFileSync(path, bytes.subarray(0, bytes.length * share));
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    },
  };

  test('is sent whenever a program saves it, in whatever way', async ({ first, folder }) => {
    const path = join(place, 'a.psd');
    writeFileSync(path, drawing({ 1: 0 }));
    await openFolder(first, folder);
    await drop(first, path);
    // No test can answer the question of the browser, so this file only sends.
    await expect(dialog(first)).toContainText('1 file linked');
    await dialog(first).getByLabel('Also update the file on this computer').uncheck();
    await press(first, 'Done');
    await expect(chip(first)).toHaveText('Synced');
    let count = 1;
    for (const save of Object.values(ways)) {
      count += 1;
      const content = drawing({ 1: count * 10 });
      await save(path, content);
      await expect.poll(() => headOf(first, folder), SLOW).toBe(sha256(content));
      await expect(chip(first)).toHaveText('Synced');
    }
    expect(await versionsOf(first, folder)).toHaveLength(count);
  });

  test('can be as large as real ones are', async ({ first, folder }) => {
    // The random picture cannot be compressed, so the file has about 156 MB.
    const [width, height] = [6250, 6250];
    const noise = Buffer.allocUnsafe(width * height * 4);
    for (let at = 0; at < noise.length; at += 4) noise.writeUInt32LE((at * 2654435761) >>> 0, at);
    const large = (left: number) => {
      const header = Buffer.alloc(26);
      header.write('8BPS');
      header.writeUInt16BE(1, 4);
      header.writeUInt16BE(4, 12);
      header.writeUInt32BE(height, 14);
      header.writeUInt32BE(width, 18);
      header.writeUInt16BE(8, 22);
      header.writeUInt16BE(3, 24);
      noise.writeUInt32LE(left, 0);
      return Buffer.concat([header, Buffer.alloc(14), noise]);
    };
    const path = join(place, 'large.psd');
    writeFileSync(path, large(1));
    await openFolder(first, folder);
    await drop(first, path);
    await expect(dialog(first)).toContainText('1 file linked', { timeout: 60_000 });
    await dialog(first).getByLabel('Also update the file on this computer').uncheck();
    await press(first, 'Done');
    await expectReady(first, 'large.psd');
    const picture = card(first, 'large.psd').locator('img');
    await expect(picture).toHaveJSProperty('complete', true);
    const content = large(2);
    expect(content.length).toBeGreaterThan(156_000_000);
    await ways['to a temporary file that gets its name']!(path, content);
    await expect.poll(() => headOf(first, folder), { timeout: 60_000 }).toBe(sha256(content));
    await expect(chip(first, 'large.psd')).toHaveText('Synced');
  });
});

test('browsers that cannot link files say so, and versions work everywhere', async ({
  first,
  folder,
  browserName,
}) => {
  const { page } = first;
  await openFolder(first, folder);
  const [one, two] = [smallPsd('a.psd'), smallPsd('a.psd')];
  await upload(first, [one!]);
  await expectReady(first, 'a.psd');
  await upload(first, [two!]);
  await press(first, 'Replace');
  await expect.poll(() => headOf(first, folder)).toBe(sha256(two!.buffer));
  await expectReady(first, 'a.psd');

  if (browserName !== 'chromium') {
    await menu(first, 'a.psd', 'Edit in Photoshop');
    await expect(dialog(first)).toContainText('Use Chrome or Edge for this');
    const file = await downloaded(first, () => press(first, 'Download file'));
    expect(sha256(file.bytes)).toBe(sha256(two!.buffer));
    await dialog(first).getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: 'Files on this computer' })).toHaveCount(0);
  }
  await card(first, 'a.psd').dblclick();
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(dialog(first).getByRole('img')).toHaveCount(2);
  await press(first, 'Restore version 1');
  await expect.poll(() => headOf(first, folder)).toBe(sha256(one!.buffer));
  await press(first, 'Close');
  await goTo(first, `/psd/folder/${folder.id}`);
  await expectReady(first, 'a.psd');
});
