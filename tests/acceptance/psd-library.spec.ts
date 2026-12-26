import { makeHeader } from '../../packages/engine/io/psd/src/samples.js';
import {
  card,
  downloaded,
  expect,
  expectReady,
  openFolder,
  sha256,
  smallPsd,
  test,
  upload,
} from './psd.js';

test('people find the library in the sidebar and make a folder in it', async ({ first }) => {
  const { page } = first;
  await page.getByRole('button', { name: 'PSD Library' }).click();
  await expect(page).toHaveURL(/\/psd$/);
  await expect(page.getByRole('button', { name: 'PSD Library' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const name = `Màn chờ ${Date.now()}`;
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Folder name').fill(name);
  await page.getByRole('button', { name: 'Create folder' }).click();
  await expect(page.locator('.crumb .cur')).toHaveText(name);
  await expect(page.getByText('Drop PSD or PSB files here')).toBeVisible();

  await page.getByRole('link', { name: 'PSD Library' }).click();
  const folder = page.getByRole('article', { name: `${name}, folder` });
  await folder.focus();
  await page.keyboard.press('F2');
  await page.getByLabel('Folder name').fill(`${name} 2`);
  await page.keyboard.press('Enter');
  const renamed = page.getByRole('article', { name: `${name} 2, folder` });
  await expect(renamed).toBeVisible();

  await renamed.focus();
  await page.keyboard.press('Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(renamed).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(renamed).toBeVisible();
  await renamed.focus();
  await page.keyboard.press('Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(renamed).toHaveCount(0);
});

test('several files go up together and come down unchanged', async ({ first, folder }) => {
  const { page } = first;
  const files = ['Nút bấm.psd', 'two.psd', 'three.psb', 'four.psd'].map(smallPsd);
  await openFolder(first, folder);
  await upload(first, files);
  await expect(page.getByRole('region', { name: 'Uploads' })).toContainText('4 files uploaded');
  await expectReady(first, ...files.map(({ name }) => name));
  await expect(page.locator('.fcard__thumb img')).toHaveCount(4);

  await card(first, 'Nút bấm.psd')
    .getByRole('button', { name: /More actions/ })
    .click();
  const original = await downloaded(first, () =>
    page.getByRole('menuitem', { name: 'Download original' }).click(),
  );
  expect(original.name.normalize('NFC')).toBe('Nút bấm.psd');
  expect(sha256(original.bytes)).toBe(sha256(files[0]!.buffer));

  await page.getByRole('button', { name: 'List view' }).click();
  const row = page.getByRole('row', { name: 'two.psd, Photoshop file' });
  await expect(row).toContainText('Ready');
  await expect(row).toContainText('16 × 16');
  await page.getByRole('button', { name: 'Grid view' }).click();
});

test('files can be dropped on a folder', async ({ first, folder }) => {
  const { page } = first;
  await openFolder(first, folder);
  const files = ['a.psd', 'b.psd'].map((name) => {
    const { buffer } = smallPsd(name);
    return { name, content: buffer.toString('base64') };
  });
  const transfer = await page.evaluateHandle((dropped) => {
    const data = new DataTransfer();
    for (const { name, content } of dropped)
      data.items.add(
        new File([Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0))], name),
      );
    return data;
  }, files);
  const area = page.locator('.drop-area');
  await area.dispatchEvent('dragover', { dataTransfer: transfer });
  await expect(page.getByText(`Drop to upload to “${folder.name}”`)).toBeVisible();
  await area.dispatchEvent('drop', { dataTransfer: transfer });
  await expectReady(first, 'a.psd', 'b.psd');
});

test('an upload can be cancelled and tried again, and other files are refused', async ({
  first,
  folder,
}) => {
  const { page } = first;
  await openFolder(first, folder);
  let isHeld = true;
  await page.route('**/api/blobs', async (route) => {
    while (isHeld) await new Promise((resolve) => setTimeout(resolve, 50));
    await route.continue().catch(() => undefined);
  });
  await upload(first, [smallPsd('slow.psd'), { name: 'photo.psd', buffer: Buffer.from('JFIF') }]);
  const uploads = page.getByRole('region', { name: 'Uploads' });
  await expect(uploads.getByRole('listitem', { name: 'photo.psd' })).toContainText(
    'Only PSD and PSB files can be added.',
  );
  await uploads.getByRole('button', { name: 'Cancel slow.psd' }).click();
  await expect(uploads.getByRole('listitem', { name: 'slow.psd' })).toContainText('Cancelled');
  await expect(card(first, 'slow.psd')).toHaveCount(0);
  isHeld = false;
  await uploads.getByRole('button', { name: 'Upload slow.psd again' }).click();
  await expectReady(first, 'slow.psd');
});

test('a name that is in use can be replaced or kept twice', async ({ first, folder }) => {
  const { page } = first;
  await openFolder(first, folder);
  await upload(first, [smallPsd('a.psd'), smallPsd('b.psd')]);
  await expectReady(first, 'a.psd', 'b.psd');

  await upload(first, [smallPsd('a.psd')]);
  await page.getByRole('dialog').getByRole('button', { name: 'Keep both' }).click();
  await expectReady(first, 'a (2).psd');

  const [newA, newB] = [smallPsd('a.psd'), smallPsd('b.psd')];
  await upload(first, [newA, newB]);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Do the same for 1 other file').check();
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Uploads' })).toContainText('5 files uploaded');
  await expectReady(first, 'a.psd', 'b.psd', 'a (2).psd');
  await expect(page.getByRole('article')).toHaveCount(3);
  const { request } = page.context();
  const content = await (await request.get(`/api/projects/${folder.id}/psds`)).json();
  const hashes = new Map(
    content.psds.map(({ name, hash }: { name: string; hash: string }) => [name, hash]),
  );
  expect(hashes.get('a.psd')).toBe(sha256(newA!.buffer));
  expect(hashes.get('b.psd')).toBe(sha256(newB!.buffer));
});

test('a damaged file says why it failed and does not stop the others', async ({
  first,
  folder,
}) => {
  const { page } = first;
  await openFolder(first, folder);
  const good = smallPsd('good.psd');
  await upload(first, [
    { name: 'huge.psd', buffer: Buffer.from(makeHeader(300_000, 300_000)) },
    { name: 'cut.psd', buffer: good.buffer.subarray(0, 60) },
    good,
  ]);
  await expectReady(first, 'good.psd');
  for (const name of ['huge.psd', 'cut.psd'])
    await expect(card(first, name)).toHaveAttribute('data-status', 'failed', { timeout: 20_000 });
  await expect(card(first, 'huge.psd').locator('.fcard__meta')).toContainText(/300,?000/);

  await card(first, 'cut.psd').dblclick();
  await expect(page.getByRole('alert')).toContainText('This file could not be processed');
  await expect(page.getByRole('alert').locator('p').first()).not.toBeEmpty();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toContainText('This file could not be processed');
  await page.getByRole('button', { name: 'Back to folder' }).click();
  await expect(card(first, 'good.psd')).toBeVisible();
});

test('the other person sees files arrive, get ready, go and come back', async ({
  first,
  second,
  folder,
}) => {
  await openFolder(second, folder);
  await openFolder(first, folder);
  await second.page.evaluate(() => Object.assign(window, { isSamePage: true }));
  await upload(first, [smallPsd('news.psd')]);
  await expectReady(second, 'news.psd');

  await card(first, 'news.psd').focus();
  await first.press('Delete');
  await first.page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(card(second, 'news.psd')).toHaveCount(0);
  await first.page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(second, 'news.psd')).toBeVisible();
  expect(await second.page.evaluate(() => 'isSamePage' in window)).toBe(true);
});

test('people who may only look get no way to change anything', async ({ first, folder }) => {
  const { page } = first;
  await openFolder(first, folder);
  await upload(first, [smallPsd('fixed.psd')]);
  await expectReady(first, 'fixed.psd');
  // The server decides on this. Here it only answers as it would for somebody else.
  await page.route(/\/api\/(projects|psds)/, async (route) => {
    if (/thumbnail|preview|pictures|manifest|events/.test(route.request().url()))
      return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replaceAll('"role":"editor"', '"role":"viewer"');
    return route.fulfill({ response, body });
  });
  await page.reload();
  await expect(card(first, 'fixed.psd')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload' })).toHaveCount(0);
  await card(first, 'fixed.psd')
    .getByRole('button', { name: /More actions/ })
    .click();
  // A new design file is their own and leaves this one as it is.
  await expect(page.getByRole('menuitem')).toHaveText([
    'Open',
    'Open as design file',
    'Copy to a new design file',
    'Download original',
    'Versions',
    'Comments',
    'Copy link',
  ]);
  await page.keyboard.press('Escape');
  await card(first, 'fixed.psd').dblclick();
  await page.getByRole('treeitem', { name: 'Only' }).click();
  await expect(page.getByRole('button', { name: 'Export Only' })).toBeEnabled();
});
