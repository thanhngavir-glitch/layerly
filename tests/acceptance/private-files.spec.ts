import type { Person } from './app.js';
import { card, expect, expectReady, goTo, openFolder, smallPsd, test, upload } from './psd.js';

const PUBLIC = 'Public – anyone with the link';
const PRIVATE = 'Private – only you';
const GONE = 'This file is private or was deleted. Ask its owner to share it.';

const dialog = ({ page }: Person) => page.getByRole('dialog', { name: 'Share this file' });
const choice = (person: Person, name: string) => dialog(person).getByRole('radio', { name });
const problem = ({ page }: Person) => page.getByRole('alert');
const openShare = ({ page }: Person) =>
  page.getByRole('button', { name: 'Share', exact: true }).click();
const close = (person: Person) =>
  dialog(person).getByRole('button', { name: 'Close', exact: true }).click();
/** Chooses, and waits until the server has it. */
async function choose(person: Person, name: string): Promise<void> {
  const saved = person.page.waitForResponse(
    (response) => response.url().endsWith('/access') && response.request().method() === 'PUT',
  );
  await choice(person, name).click();
  expect((await saved).ok()).toBe(true);
}
const idOf = (url: string) => /\/editor\/([\w-]+)/.exec(url)![1]!;
async function remove(person: Person, url: string): Promise<void> {
  await person.page.goto('about:blank');
  await person.page.context().request.delete(`/api/files/${idOf(url)}`);
}

test('a file that its owner makes private closes for everybody else, also for an admin', async ({
  visit,
}) => {
  const owner = await visit({ signInAs: 2 });
  const admin = await visit({ signInAs: 1 });
  const url = await owner.createEmptyFile();
  await admin.open(url);
  await admin.draw('r', [300, 200], [400, 260]);
  await expect(owner.layer('Rectangle')).toBeVisible();
  await expect(admin.status).toHaveText('Saved');

  // The other person sees who can open it, and that they have no say in it.
  await openShare(admin);
  await expect(dialog(admin)).toContainText(PUBLIC);
  await expect(dialog(admin)).toContainText('who owns this file, can change this.');
  await expect(dialog(admin).getByRole('radio')).toHaveCount(0);
  await close(admin);

  await openShare(owner);
  await expect(choice(owner, PUBLIC)).toBeChecked();
  await expect(dialog(owner)).toContainText('Everyone with an account here can open this link');
  await choose(owner, PRIVATE);
  await expect(dialog(owner)).toContainText('this link works only for you');
  await expect(problem(admin)).toContainText(GONE);
  await expect(problem(admin)).not.toContainText('not saved');
  await expect(owner.layer('Rectangle')).toBeVisible();
  await expect(owner.peers).toHaveCount(0);

  admin.expectedProblems.push(/status of 404 .*\/api\/files\//);
  await admin.page.reload();
  await expect(problem(admin)).toContainText(GONE);
  const { request } = admin.page.context();
  expect((await request.get(`/api/files/${idOf(url)}`)).status()).toBe(404);

  // Public again: a reload is enough, and the choice is still there after one.
  await owner.page.reload();
  await owner.isReady();
  await openShare(owner);
  await expect(choice(owner, PRIVATE)).toBeChecked();
  await choose(owner, PUBLIC);
  await admin.page.reload();
  await admin.isReady();
  await expect(admin.layer('Rectangle')).toBeVisible();
  await admin.page.goto('about:blank');
  await remove(owner, url);
});

test('changes that had not arrived wait in the tab until the file is public again', async ({
  visit,
}) => {
  const owner = await visit({ signInAs: 2 });
  const other = await visit({ signInAs: 3 });
  const url = await owner.createEmptyFile();
  await other.open(url);
  other.expectedProblems.push(/status of 404 .*\/api\/files\//, /ERR_INTERNET_DISCONNECTED/);
  await other.page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(other.status).not.toHaveText('Saved');
  await other.draw('r', [300, 200], [400, 260]);
  await expect(other.layer('Rectangle')).toBeVisible();
  await openShare(owner);
  await choose(owner, PRIVATE);
  await other.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(problem(other)).toContainText(GONE);
  await expect(problem(other)).toContainText('Your last changes are not saved yet.');
  await other.page.reload();
  await expect(problem(other)).toContainText(GONE);
  await expect(owner.layers).toHaveCount(0);

  await choose(owner, PUBLIC);
  await other.page.reload();
  await other.isReady();
  await expect(other.layer('Rectangle')).toBeVisible();
  await expect(owner.layer('Rectangle')).toBeVisible();
  await other.page.goto('about:blank');
  await remove(owner, url);
});

test('whom the owner can mention follows who can open the file, in all of their windows', async ({
  visit,
}) => {
  const [owner, elsewhere] = [await visit({ signInAs: 2 }), await visit({ signInAs: 2 })];
  const other = await visit({ signInAs: 3 });
  const me = await other.page.context().request.get('/api/auth/me');
  const { name } = (await me.json()) as { name: string };
  const url = await owner.createEmptyFile();
  await elsewhere.open(url);
  const field = ({ page }: Person) => page.getByRole('textbox', { name: 'Add a comment' });
  const offered = ({ page }: Person) => page.getByRole('option', { name });
  for (const person of [owner, elsewhere]) {
    await person.canvas.focus();
    await person.press('c');
    await person.click([300, 300]);
    await field(person).pressSequentially(`@${name.slice(0, 3)}`);
    await expect(offered(person)).toBeVisible();
  }
  for (const [option, count] of [[PRIVATE, 0], [PUBLIC, 1]] as const) {
    await openShare(owner);
    await choose(owner, option);
    await close(owner);
    for (const person of [owner, elsewhere]) {
      await field(person).focus();
      await expect(offered(person)).toHaveCount(count);
    }
  }
  await elsewhere.page.goto('about:blank');
  await remove(owner, url);
});

test('the list of files shows a lock and offers the same choice, also with the keyboard', async ({
  visit,
}) => {
  const owner = await visit({ signInAs: 2 });
  const url = await owner.createEmptyFile();
  const name = `Private ${Date.now()}`;
  const { page } = owner;
  await page.context().request.patch(`/api/files/${idOf(url)}`, { data: { name } });
  await goTo(owner, '/files');
  const file = page.getByRole('article', { name: `${name}, design file` });
  await expect(file).toBeVisible();
  await expect(file.getByRole('img', { name: 'Private' })).toHaveCount(0);

  await file.focus();
  await owner.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Share and access…' }).press('Enter');
  await expect(choice(owner, PUBLIC)).toBeChecked();
  await choice(owner, PUBLIC).focus();
  await owner.press('ArrowDown');
  await expect(choice(owner, PRIVATE)).toBeChecked();
  await expect(file.getByRole('img', { name: 'Private' })).toBeVisible();
  await owner.press('Escape');
  await expect(dialog(owner)).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('article', { name: `${name}, design file, private` })).toBeVisible();
  await page.getByRole('button', { name: 'List view' }).click();
  const row = page.getByRole('row', { name: `${name}, design file, private` });
  await expect(row.getByRole('img', { name: 'Private' })).toBeVisible();
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Share and access…' }).click();
  await choose(owner, PUBLIC);
  await expect(row).toHaveCount(0);
  await close(owner);
  await page.getByRole('button', { name: 'Grid view' }).click();
  await remove(owner, url);
});

test('the design file of a PSD says why it stays public', async ({ visit, folder }) => {
  const owner = await visit({ signInAs: 2 });
  await openFolder(owner, folder);
  const file = smallPsd('Banner.psd');
  await upload(owner, [file]);
  await expectReady(owner, file.name);
  await card(owner, file.name).click({ button: 'right' });
  await owner.page.getByRole('menuitem', { name: 'Open as design file' }).click();
  await owner.isReady();
  const url = owner.page.url();
  await openShare(owner);
  await expect(dialog(owner)).toContainText('This file belongs to a PSD.');
  await expect(dialog(owner)).toContainText('it cannot be private');
  await expect(dialog(owner).getByRole('radio')).toHaveCount(0);
  const refused = await owner.page
    .context()
    .request.put(`/api/files/${idOf(url)}/access`, { data: { isPrivate: true } });
  expect(refused.status()).toBe(409);
  await remove(owner, url);
});
