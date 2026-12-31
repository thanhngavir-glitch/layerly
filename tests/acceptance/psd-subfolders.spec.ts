import type { Person } from './app.js';
import {
  card,
  expect,
  expectReady,
  goTo,
  openFolder,
  smallPsd,
  test as base,
  upload,
  type Folder,
} from './psd.js';

/** A folder that somebody else is in as well, with files in it that are ready. */
const test = base.extend<{ filled: (parent: Folder, ...names: string[]) => Promise<Folder> }>({
  filled: async ({ first }, use) => {
    await use(async (parent, ...names) => {
      const inside = await makeFolder(first, 'Inside', parent);
      await openFolder(first, parent);
      if (names.length === 0) return inside;
      await upload(first, names.map(smallPsd));
      await expectReady(first, ...names);
      await first.page.getByRole('button', { name: 'Close uploads' }).click();
      return inside;
    });
  },
});
async function makeFolder({ page }: Person, name: string, parent: Folder): Promise<Folder> {
  const { request } = page.context();
  const made = await request.post(`/api/projects/${parent.id}/folders`, { data: { name } });
  expect(made.status()).toBe(201);
  return (await made.json()) as Folder;
}
const folderCard = ({ page }: Person, name: string) =>
  page.getByRole('article', { name: `${name}, folder`, exact: true });
const search = ({ page }: Person) =>
  page.getByRole('searchbox', { name: 'Search all folders and PSD files' });
const crumbs = ({ page }: Person) => page.locator('.crumb');
const toasts = ({ page }: Person) => page.locator('.toast-host');
const dialog = ({ page }: Person) => page.getByRole('dialog');
const more = (person: Person, name: string) =>
  card(person, name)
    .getByRole('button', { name: /More actions/ })
    .click();
const choose = ({ page }: Person, name: string | RegExp) =>
  page.getByRole('menuitem', { name }).click();
const pick = async (person: Person, name: string) => {
  await dialog(person).getByText(name, { exact: true }).click();
  await dialog(person).getByRole('button', { name: 'Move', exact: true }).click();
};
/** The page must not have been loaded again. */
const mark = ({ page }: Person) => page.evaluate(() => Object.assign(window, { isSamePage: true }));
const isMarked = ({ page }: Person) => page.evaluate(() => 'isSamePage' in window);

test('a folder is made in a folder, and the way to it leads back', async ({ first, folder }) => {
  const { page } = first;
  await openFolder(first, folder);
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Folder name').fill('Màn chờ');
  await page.getByRole('button', { name: 'Create folder' }).click();
  await expect(crumbs(first)).toHaveText(`PSD Library/${folder.name}/Màn chờ`);
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Folder name').fill('Icons');
  await page.getByRole('button', { name: 'Create folder' }).click();
  await expect(crumbs(first)).toHaveText(`PSD Library/${folder.name}/Màn chờ/Icons`);
  await upload(first, [smallPsd('a.psd')]);
  await expectReady(first, 'a.psd');

  await page.getByRole('link', { name: 'Màn chờ' }).click();
  await expect(folderCard(first, 'Icons')).toContainText('1 file');
  await page.getByRole('link', { name: folder.name }).click();
  // It holds only a folder, and still shows what there is.
  await expect(folderCard(first, 'Màn chờ')).toContainText('1 folder · 1 file');
  await expect(folderCard(first, 'Màn chờ').locator('.fold__thumbs img')).toHaveCount(1);
  await expect(page.getByText('Drop PSD or PSB files here')).toHaveCount(0);

  await page.getByRole('link', { name: 'PSD Library' }).click();
  await expect(folderCard(first, folder.name)).toContainText('2 folders · 1 file');
  await expect(folderCard(first, 'Màn chờ')).toHaveCount(0);
  await search(first).fill('man cho');
  await expect(folderCard(first, 'Màn chờ').first()).toContainText(`in ${folder.name}`);
});

test('a search finds folders and files in the whole library, from every page', async ({
  first,
  folder,
  filled,
}) => {
  const { page } = first;
  const word = `Bang hội ${Date.now()}`;
  const plain = word.replace('ộ', 'o').toLowerCase();
  const inside = await filled(folder, `${word} a.psd`);
  const deep = await makeFolder(first, word, inside);
  await openFolder(first, deep);
  await upload(first, [smallPsd(`${word} b.psd`)]);
  await expectReady(first, `${word} b.psd`);

  await page.getByRole('link', { name: 'PSD Library' }).click();
  await search(first).fill(plain);
  await expect(page.getByText('1 folder · 2 files', { exact: true })).toBeVisible();
  await expect(folderCard(first, word)).toContainText(`in ${folder.name} / Inside`);
  await expect(card(first, `${word} b.psd`)).toContainText(`in ${folder.name} / Inside / ${word}`);
  await expect(card(first, `${word} b.psd`).locator('img')).toBeVisible();
  await more(first, `${word} b.psd`);
  await choose(first, 'Open its folder');
  await expect(crumbs(first)).toContainText(`Inside/${word}`);

  // What is in the open folder comes first, with all that can be done with it there.
  await openFolder(first, folder);
  await search(first).fill(plain);
  await expect(page.getByText('In this folder: 1 file', { exact: true })).toBeVisible();
  await expect(page.getByText('In other folders: 1 folder · 1 file')).toBeVisible();
  const names = page.getByRole('article').locator('.fcard__name');
  await expect(names).toHaveText([`${word} a.psd`, word, `${word} b.psd`]);
  await search(first).fill('nothing has this name');
  await expect(page.getByText('No folders or files match “nothing has this name”.')).toBeVisible();

  await search(first).fill(plain);
  await page.route('**/api/psds', (route) => route.abort());
  first.expectedProblems.push(/ERR_FAILED|NetworkError|access control|due to/);
  await page.getByRole('link', { name: 'PSD Library' }).click();
  await search(first).fill(plain);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.unroute('**/api/psds');
  await page.getByRole('button', { name: 'Try again' }).click();
  await card(first, `${word} b.psd`).dblclick();
  await expect(page).toHaveURL(/\/psd\/[\w-]{36}$/);
});

test('the end of a long path stays in sight, and its middle is in a menu', async ({
  first,
  folder,
}) => {
  const { page } = first;
  let deepest = folder;
  for (const name of ['A folder with a long name', 'Another one', 'Popups', 'Buttons'])
    deepest = await makeFolder(first, name, deepest);
  await openFolder(first, deepest);
  await expect(crumbs(first)).toHaveText('PSD Library//Another one/Popups/Buttons');
  const above = ['PSD Library', folder.name, 'A folder with a long name', 'Another one', 'Popups'];
  // With less room only the menu is left of the way back, and it still has all of it.
  for (const width of [1280, 900, 800]) {
    await page.setViewportSize({ width, height: 600 });
    await expect(crumbs(first).getByText('Buttons')).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Folders above' }).click();
    await expect(page.getByRole('menuitem')).toHaveText(above);
    await first.press('Escape');
  }
  await page.getByRole('button', { name: 'Folders above' }).click();
  await choose(first, folder.name);
  await expect(crumbs(first)).toHaveText(`PSD Library/${folder.name}`);
  await expect(page.getByRole('link', { name: 'PSD Library' })).toBeInViewport();
});

test('a file goes to another folder from its menu, with only the keyboard', async ({
  first,
  folder,
  filled,
  browserName,
}) => {
  const { page } = first;
  await filled(folder, 'a.psd', 'b.psd');
  const { request } = page.context();
  const [file] = (await (await request.get(`/api/projects/${folder.id}/psds`)).json()).psds.filter(
    ({ name }: { name: string }) => name === 'a.psd',
  );
  await card(first, 'a.psd').focus();
  await first.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Move to…' })).toBeVisible();
  await first.press('ArrowUp');
  await first.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Move to…' })).toBeFocused();
  await first.press('Enter');
  await expect(dialog(first)).toContainText('Move “a.psd”');
  await expect(dialog(first).getByLabel(`${folder.name}, the files are here`)).toBeDisabled();
  await dialog(first).getByLabel('Find a folder').fill('inside');
  // Safari only goes to fields of text without the Alt key.
  await first.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await first.press('Space');
  await first.press('Enter');
  await expect(toasts(first)).toContainText('“a.psd” moved to “Inside”.');
  await expect(card(first, 'a.psd')).toHaveCount(0);
  await expect(card(first, 'b.psd')).toBeVisible();

  await folderCard(first, 'Inside').dblclick();
  await expect(card(first, 'a.psd')).toHaveAttribute('data-status', 'ready');
  // Links from before still work, and lead back to the new folder.
  await goTo(first, `/psd/${file.id}`);
  await page.getByRole('button', { name: 'Back to folder' }).click();
  await expect(crumbs(first)).toHaveText(`PSD Library/${folder.name}/Inside`);
});

test('several files are dragged onto a folder, and people in both folders see it', async ({
  first,
  second,
  visit,
  folder,
  filled,
}) => {
  const inside = await filled(folder, 'a.psd', 'b.psd', 'c.psd', 'd.psd');
  await openFolder(second, inside);
  await mark(second);
  const third = await visit({ signInAs: 3 });
  await openFolder(third, folder);
  await expect(card(third, 'a.psd')).toBeVisible();
  await mark(third);
  await first.page.getByRole('button', { name: 'Sort by: Last added' }).click();
  await first.page.getByRole('menuitemcheckbox', { name: 'Alphabetical' }).click();
  await card(first, 'a.psd').click();
  await card(first, 'c.psd').click({ modifiers: ['Shift'] });
  await expect(first.page.getByText('3 files selected')).toBeVisible();
  await card(first, 'b.psd').click({ modifiers: ['ControlOrMeta'] });
  await expect(first.page.getByText('2 files selected')).toBeVisible();

  await card(first, 'c.psd').dragTo(folderCard(first, 'Inside'));
  await expect(toasts(first)).toContainText('2 files moved to “Inside”.');
  await expect(card(first, 'a.psd')).toHaveCount(0);
  await expect(card(first, 'b.psd')).toBeVisible();
  await expect(folderCard(first, 'Inside')).toContainText('2 files');
  await expect(card(second, 'a.psd')).toBeVisible();
  await expect(card(second, 'c.psd')).toBeVisible();
  // So does somebody who looks at the folder that they came from.
  await expect(card(third, 'a.psd')).toHaveCount(0);
  await expect(card(third, 'c.psd')).toHaveCount(0);
  await expect(card(third, 'b.psd')).toBeVisible();
  await expect(folderCard(third, 'Inside')).toContainText('2 files');

  // One that is not selected goes alone.
  await card(first, 'b.psd').click();
  await card(first, 'd.psd').dragTo(folderCard(first, 'Inside'));
  await expect(card(second, 'd.psd')).toBeVisible();
  await expect(card(first, 'b.psd')).toBeVisible();
  expect([await isMarked(second), await isMarked(third)]).toEqual([true, true]);
});

test('a name that is in use in the other folder is never written over', async ({
  first,
  folder,
  filled,
}) => {
  const { page } = first;
  const inside = await filled(folder, 'a.psd', 'b.psd');
  await openFolder(first, inside);
  await upload(first, [smallPsd('a.psd')]);
  await expectReady(first, 'a.psd');
  await openFolder(first, folder);
  await card(first, 'a.psd').focus();
  await first.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Move to…' }).click();
  first.expectedProblems.push(/status of 409 .*\/moved/);
  await pick(first, 'Inside');
  await expect(dialog(first)).toContainText(
    'There already is a file called “a.psd” in “Inside”. Nothing was moved yet.',
  );
  await dialog(first).getByRole('button', { name: 'Move only the others' }).click();
  await expect(toasts(first)).toContainText('“b.psd” moved to “Inside”. 1 file stayed here.');
  await expect(card(first, 'a.psd')).toBeVisible();

  await more(first, 'a.psd');
  await choose(first, 'Move to…');
  await pick(first, 'Inside');
  await dialog(first).getByRole('button', { name: 'Keep both' }).click();
  await expect(toasts(first)).toContainText('“a (2).psd” moved to “Inside”.');
  await folderCard(first, 'Inside').dblclick();
  for (const name of ['a.psd', 'a (2).psd', 'b.psd']) await expect(card(first, name)).toBeVisible();
});

test('another person sees folders come, change, go and come back', async ({
  first,
  second,
  folder,
  filled,
}) => {
  const inside = await filled(folder);
  const deep = await makeFolder(first, 'Deep', inside);
  await openFolder(second, deep);
  await mark(second);
  await folderCard(first, 'Inside').focus();
  await first.press('F2');
  await first.page.getByLabel('Folder name').fill('Renamed');
  await first.press('Enter');
  await expect(crumbs(second)).toHaveText(`PSD Library/${folder.name}/Renamed/Deep`);
  await makeFolder(first, 'New', deep);
  await expect(folderCard(second, 'New')).toBeVisible();

  second.expectedProblems.push(/status of 404 .*\/api\/projects\//);
  await folderCard(first, 'Renamed').focus();
  await first.press('Delete');
  await expect(dialog(first)).toContainText('“Renamed” and everything in it will be removed');
  await dialog(first).getByRole('button', { name: 'Delete' }).click();
  await expect(folderCard(first, 'Renamed')).toHaveCount(0);
  await expect(second.page.getByRole('alert')).toContainText('This folder was deleted');
  await first.page.getByRole('button', { name: 'Undo' }).click();
  await expect(folderCard(first, 'Renamed')).toBeVisible();
  await expect(folderCard(second, 'New')).toBeVisible();
  expect(await isMarked(second)).toBe(true);
});

test('files from the computer are dropped on a folder, and go into it', async ({
  first,
  folder,
  filled,
}) => {
  const { page } = first;
  const inside = await filled(folder);
  const dropped = smallPsd('dropped.psd').buffer.toString('base64');
  const transfer = await page.evaluateHandle((content) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0));
    data.items.add(new File([bytes], 'dropped.psd'));
    return data;
  }, dropped);
  await page.locator('.drop-area').dispatchEvent('dragover', { dataTransfer: transfer });
  await expect(page.getByText(`Drop to upload to “${folder.name}”`)).toBeVisible();
  await folderCard(first, 'Inside').dispatchEvent('dragover', { dataTransfer: transfer });
  await expect(page.getByText('Drop to upload to “Inside”')).toBeVisible();
  await folderCard(first, 'Inside').dispatchEvent('drop', { dataTransfer: transfer });
  await expect(page.getByText(/Drop to upload/)).toHaveCount(0);
  await expect(folderCard(first, 'Inside')).toContainText('1 file');
  await expect(card(first, 'dropped.psd')).toHaveCount(0);
  await openFolder(first, inside);
  await expectReady(first, 'dropped.psd');
});

test('people who may only look go through folders, and get no way to change them', async ({
  visit,
  folder,
  filled,
}) => {
  await filled(folder, 'a.psd');
  const dev = await visit({ signInAs: 4 });
  await openFolder(dev, folder);
  await expect(card(dev, 'a.psd')).toBeVisible();
  await expect(dev.page.getByRole('button', { name: 'New folder' })).toHaveCount(0);
  await expect(card(dev, 'a.psd')).not.toHaveAttribute('draggable', 'true');
  await more(dev, 'a.psd');
  await expect(dev.page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible();
  await expect(dev.page.getByRole('menuitem', { name: /Move/ })).toHaveCount(0);
  await dev.press('Escape');
  await folderCard(dev, 'Inside')
    .getByRole('button', { name: /More actions/ })
    .click();
  await expect(dev.page.getByRole('menuitem')).toHaveText(['Open', 'Copy link']);
  await dev.press('Escape');
  await folderCard(dev, 'Inside').dblclick();
  await expect(crumbs(dev)).toHaveText(`PSD Library/${folder.name}/Inside`);
});

test('files in a folder in a folder can be found while designing', async ({
  first,
  folder,
  filled,
}) => {
  const { page } = first;
  const inside = await filled(folder);
  await openFolder(first, inside);
  await upload(first, [smallPsd('deep.psd')]);
  await expectReady(first, 'deep.psd');
  await goTo(first, '/files');
  await first.createEmptyFile();
  await page.getByRole('navigation').getByRole('button', { name: 'Assets', exact: true }).click();
  const assets = page.getByRole('region', { name: 'Assets' });
  // The panel remembers where it was, which is another folder.
  const back = assets.getByRole('button', { name: /^Back/ });
  while (await back.isVisible()) await back.click();
  await expect(assets.getByRole('button', { name: folder.name, exact: true })).toBeVisible();
  await expect(assets.getByRole('button', { name: 'Inside', exact: true })).toHaveCount(0);
  await assets.getByRole('button', { name: folder.name, exact: true }).click();
  await assets.getByRole('button', { name: 'Inside', exact: true }).click();
  await assets.getByRole('button', { name: 'deep.psd', exact: true }).click();
  for (const place of ['Inside', folder.name, 'PSD Library']) {
    await assets.getByRole('button', { name: /^Back to/ }).click();
    await expect(assets.locator('.library__title')).toHaveText(place);
  }
});
