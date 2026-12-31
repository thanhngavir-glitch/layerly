import type { Person } from './app.js';
import {
  card,
  expect,
  expectReady,
  goTo,
  layersAreDrawn,
  openFolder,
  smallPsd,
  test,
  upload,
  type Folder,
} from './psd.js';

const entry = ({ page }: Person, name: string) =>
  page.getByLabel(new RegExp(`^${name}, (design|Photoshop) file$`));
const tab = ({ page }: Person, name: string) => page.getByRole('tab', { name, exact: true });
const search = ({ page }: Person) => page.getByRole('searchbox', { name: 'Search files' });
const shown = (person: Person) =>
  person.page
    .locator('.fcard, .flist .row')
    .evaluateAll((all) => all.map((each) => each.getAttribute('aria-label')!));
const choose = async (person: Person, name: string, action: string) => {
  await entry(person, name).click({ button: 'right' });
  await person.page.getByRole('menuitem', { name: action, exact: true }).click();
};
const toRecents = async (person: Person) => {
  await goTo(person, '/files');
  await expect(tab(person, 'Recently viewed')).toHaveAttribute('aria-selected', 'true');
};
const makeDesign = async ({ page }: Person, name: string) => {
  const made = await page.context().request.post('/api/files', { data: { name } });
  return ((await made.json()) as { id: string }).id;
};
const addPsd = async (person: Person, folder: Folder, name: string) => {
  await openFolder(person, folder);
  await upload(person, [smallPsd(name)]);
  await expectReady(person, name);
  const { request } = person.page.context();
  const { psds } = (await (await request.get(`/api/projects/${folder.id}/psds`)).json()) as {
    psds: { id: string }[];
  };
  return psds[0]!.id;
};

test('files opened by a link stay in the recents of the account', async ({
  first,
  second,
  folder,
}) => {
  const run = Date.now();
  const design = `Poster ${run}`;
  const photo = `popup ${run}.psd`;
  const { request } = first.page.context();
  const designId = await makeDesign(first, design);
  try {
    const psdId = await addPsd(first, folder, photo);
    await second.open(`/editor/${designId}`);
    await goTo(second, `/psd/${psdId}`);
    await layersAreDrawn(second);
    await toRecents(second);
    const both = [`${photo}, Photoshop file`, `${design}, design file`];
    await expect(entry(second, photo)).toBeVisible();
    expect((await shown(second)).slice(0, 2)).toEqual(both);

    await second.page.getByRole('button', { name: /^Your account/ }).click();
    await second.page.getByRole('menuitem', { name: 'Log out' }).click();
    await expect(second.page).toHaveURL(/\/login$/);
    await goTo(second, '/?as=2');
    await expect(entry(second, photo)).toBeVisible();
    expect((await shown(second)).slice(0, 2)).toEqual(both);
    await expect(entry(second, photo).locator('.fcard__thumb img')).toBeVisible();
    await expect(entry(second, photo)).toContainText(/Photoshop file by \S/);
    await expect(entry(second, design)).toContainText(/Design file by (?!you)\S.*Viewed just now/);
    await tab(second, 'Your files').click();
    await expect(entry(second, design)).toHaveCount(0);

    // Nothing is offered that only the owner may do, neither in the menu nor by a key.
    await tab(second, 'Recently viewed').click();
    await entry(second, design).click({ button: 'right' });
    const items = second.page.getByRole('menuitem');
    await expect(items).toHaveText(['Open', 'Open in new tab', 'Copy link', 'Remove from recents']);
    await second.press('Escape');
    for (const key of ['F2', 'Delete']) await entry(second, design).press(key);
    await expect(second.page.getByRole('dialog')).toHaveCount(0);
    await expect(second.page.getByRole('textbox', { name: 'File name' })).toHaveCount(0);

    await choose(second, design, 'Remove from recents');
    await expect(entry(second, design)).toHaveCount(0);
    await toRecents(second);
    await expect(entry(second, photo)).toBeVisible();
    await expect(entry(second, design)).toHaveCount(0);
    await second.open(`/editor/${designId}`);
    await toRecents(second);
    await expect(entry(second, design)).toBeVisible();
    expect((await shown(second))[0]).toBe(`${design}, design file`);

    // A deleted file is hidden, also while the page stays open, and comes back with the file.
    const comeBack = () =>
      second.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await request.delete(`/api/psds/${psdId}`);
    await comeBack();
    await expect(entry(second, photo)).toHaveCount(0);
    await expect(entry(second, design)).toBeVisible();
    await request.post(`/api/psds/${psdId}/restore`);
    await comeBack();
    await expect(entry(second, photo)).toBeVisible();
    await entry(second, photo).press('Enter');
    await expect(second.page).toHaveURL(new RegExp(`/psd/${psdId}$`));
    await layersAreDrawn(second);
  } finally {
    await second.page.goto('about:blank');
    await request.delete(`/api/files/${designId}`);
  }
});

test('own files are easy to find before they are opened, and both lists work alike', async ({
  first,
  folder,
}) => {
  const run = Date.now();
  const [alpha, beta] = [`Alpha ${run}`, `Beta ${run}`];
  const photo = `middle ${run}.psd`;
  const { page } = first;
  const { request } = page.context();
  const ids = [await makeDesign(first, alpha), await makeDesign(first, beta)];
  try {
    await addPsd(first, folder, photo);
    await toRecents(first);
    await search(first).fill(String(run));
    await expect(page.getByText(`No files match “${run}” in Recently viewed.`)).toBeVisible();
    await page.getByRole('button', { name: 'Look in Your files' }).click();
    await expect(tab(first, 'Your files')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => shown(first)).toEqual([`${beta}, design file`, `${alpha}, design file`]);

    // From the list, from the folder of the library, and by an address.
    await entry(first, alpha).dblclick();
    await first.isReady();
    await openFolder(first, folder);
    await card(first, photo).dblclick();
    await layersAreDrawn(first);
    await first.open(`/editor/${ids[1]}`);
    await toRecents(first);
    await search(first).fill(String(run));
    const byName = [`${alpha}, design file`, `${beta}, design file`, `${photo}, Photoshop file`];
    await expect.poll(() => shown(first)).toEqual([byName[1], byName[2], byName[0]]);

    const sort = page.getByRole('button', { name: /^Sort by/ });
    await sort.click();
    await page.getByRole('menuitemcheckbox', { name: 'Alphabetical' }).click();
    await expect.poll(() => shown(first)).toEqual(byName);
    await tab(first, 'Your files').click();
    await expect.poll(() => shown(first)).toEqual(byName.slice(0, 2));

    await page.getByRole('button', { name: 'List view' }).click();
    await expect(page.getByRole('columnheader')).toHaveText(['Name', 'Last modified', 'Created']);
    await tab(first, 'Recently viewed').click();
    const headers = ['Name', 'Last viewed', 'Kind', 'Made by'];
    await expect(page.getByRole('columnheader')).toHaveText(headers);
    await expect(entry(first, photo).getByRole('cell')).toHaveText(
      [photo, 'just now', 'Photoshop file', 'you'],
    );
    await page.getByRole('button', { name: 'Grid view' }).click();
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 700 });
    await expect(tab(first, 'Your files')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(size);

    // What belongs to the person can be renamed and deleted from here as well.
    await choose(first, beta, 'Rename');
    await page.getByRole('textbox', { name: 'File name' }).fill(`Gamma ${run}`);
    await first.press('Enter');
    await expect(entry(first, `Gamma ${run}`)).toBeVisible();
    await choose(first, `Gamma ${run}`, 'Delete…');
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(entry(first, `Gamma ${run}`)).toHaveCount(0);
    await tab(first, 'Your files').click();
    await expect.poll(() => shown(first)).toEqual([byName[0]]);
  } finally {
    for (const id of ids) await request.delete(`/api/files/${id}`);
  }
});

test('an earlier version with its comments counts as opening the file, news about it does not', async ({
  first,
  second,
  folder,
}) => {
  const photo = `versions ${Date.now()}.psd`;
  const psdId = await addPsd(first, folder, photo);
  const { request } = first.page.context();
  const versions = async () =>
    (await (await request.get(`/api/psds/${psdId}/versions`)).json()) as { id: string }[];
  const [earlier] = await versions();
  await upload(first, [smallPsd(photo)]);
  await first.page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect.poll(async () => (await versions()).length).toBe(2);

  await goTo(second, `/psd/${psdId}/versions/${earlier!.id}`);
  await expect(second.page).toHaveURL(/\/versions\//);
  await expect(second.page.getByRole('tab', { name: 'All versions' })).toBeVisible();
  await toRecents(second);
  await expect(entry(second, photo)).toBeVisible();

  // The page of the file is still open somewhere when it is removed and then changed.
  const watching = await second.page.context().newPage();
  const counted = watching.waitForResponse((reply) => reply.url().endsWith('/opened'));
  await watching.goto(`/psd/${psdId}`);
  await counted;
  await toRecents(second);
  await choose(second, photo, 'Remove from recents');
  await expect(entry(second, photo)).toHaveCount(0);
  const asked = watching.waitForResponse((reply) => reply.url().endsWith(`/api/psds/${psdId}`));
  await request.post(`/api/psds/${psdId}/editing`);
  await asked;
  await toRecents(second);
  await expect(tab(second, 'Recently viewed')).toBeVisible();
  await expect(second.page.locator('.fb-content')).not.toContainText('Loading');
  await expect(entry(second, photo)).toHaveCount(0);
  await watching.close();
});
