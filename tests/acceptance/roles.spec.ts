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
} from './psd.js';

type Role = 'admin' | 'boss' | 'lead' | 'dev' | 'art';
type Account = { id: string; email: string; role: Role };

/** The sample people start with one role each. A test that changes them puts them back. */
const test = base.extend<{ dev: Person; artist: Person }>({
  dev: async ({ visit }, use) => use(await visit({ signInAs: 4 })),
  artist: async ({ visit }, use) => use(await visit({ signInAs: 5 })),
});
const button = ({ page }: Person, name: string) => page.getByRole('button', { name, exact: true });
const pins = ({ page }: Person) =>
  page.getByRole('group', { name: 'Comment pins' }).getByRole('button');
const thread = ({ page }: Person) => page.getByRole('dialog', { name: 'Comment thread' });
const composer = ({ page }: Person) => page.getByRole('textbox', { name: 'Add a comment' });
const toast = ({ page }: Person) => page.locator('.toast-host');

async function putBack({ page }: Person, email: string, role: Role): Promise<void> {
  const { request } = page.context();
  const all = (await (await request.get('/api/admin/users')).json()) as Account[];
  const { id } = all.find((account) => account.email === email)!;
  await request.patch(`/api/admin/users/${id}`, { data: { role } });
}
async function choose(admin: Person, email: string, role: string): Promise<void> {
  const row = admin.page.getByRole('row').filter({ hasText: email });
  await row.getByRole('button', { name: /^Role of/ }).click();
  await admin.page.getByRole('menuitemcheckbox', { name: new RegExp(`^${role}`) }).click();
  await expect(row.getByRole('button', { name: /^Role of/ })).toHaveText(role);
}

test('an artist answers comments in a design file but cannot start one', async ({
  first,
  artist,
}) => {
  const url = await first.createEmptyFile();
  await artist.open(url);
  await first.canvas.focus();
  await first.press('c');
  await first.click([200, 200]);
  await composer(first).fill('Is this final?');
  await first.press('Enter');
  await expect(pins(artist)).toHaveCount(1);

  await artist.canvas.focus();
  await artist.press('c');
  await artist.click([400, 300]);
  await expect(toast(artist)).toContainText('not start new ones');
  await expect(composer(artist)).toHaveCount(0);
  await pins(artist).click();
  const field = thread(artist).getByRole('textbox', { name: 'Reply' });
  await field.fill('Not yet');
  await field.press('Enter');
  await expect(thread(first).getByRole('article')).toHaveCount(2);
  await thread(artist).getByRole('button', { name: 'Resolve thread' }).click();
  await expect(pins(first)).toHaveClass(/is-resolved/);
  // They draw like everybody else.
  await artist.draw('r', [300, 300], [400, 400]);
  await expect(first.layers).toHaveCount(1);
});

test('a dev draws and comments, but changes nothing in the library', async ({
  first,
  dev,
  folder,
}) => {
  await openFolder(first, folder);
  await upload(first, [smallPsd('a.psd')]);
  await expectReady(first, 'a.psd');
  await openFolder(dev, folder);
  for (const name of ['Upload', 'Link a folder', 'New folder'])
    await expect(button(dev, name)).toHaveCount(0);
  await card(dev, 'a.psd')
    .getByRole('button', { name: /More actions/ })
    .click();
  await expect(dev.page.getByRole('menuitem')).toHaveText([
    'Open',
    'Open as design file',
    'Copy to a new design file',
    'Download original',
    'Versions',
    'Comments',
    'Copy link',
  ]);
  await dev.press('Escape');

  // Dropping a file says why nothing happens.
  await dev.page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['8BPS'], 'b.psd'));
    const area = document.querySelector('.drop-area')!;
    for (const type of ['dragover', 'drop'])
      area.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(toast(dev)).toContainText('not add or change any');
  await expect(dev.page.getByRole('region', { name: 'Uploads' })).toHaveCount(0);

  await card(dev, 'a.psd').dblclick();
  const panel = dev.page.getByRole('region', { name: 'Photoshop' });
  await expect(panel).toContainText('not add or change any');
  await expect(button(dev, 'Edit in Photoshop')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Versions' }).click();
  await expect(button(dev, 'Download version 1')).toBeVisible();
  await dev.press('Escape');
  const { request } = dev.page.context();
  const refused = await request.post('/api/blobs', {
    data: smallPsd('b.psd').buffer,
    headers: { 'content-type': 'application/octet-stream' },
  });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error).toBe('cannot_write_library');

  await goTo(dev, '/files');
  const url = await dev.createEmptyFile();
  await dev.draw('r', [100, 100], [200, 200]);
  await expect(dev.layers).toHaveCount(1);
  await dev.press('c');
  await dev.click([300, 300]);
  await composer(dev).fill('Done');
  await dev.press('Enter');
  await expect(pins(dev)).toHaveCount(1);
  await expect(dev.status).toHaveText('Saved');
  await dev.page.goto('about:blank');
  await first.page.context().request.delete(`/api/files/${url.split('/').at(-1)}`);
});

test('the screen of a person follows when an admin changes their role', async ({
  first,
  artist,
  folder,
}) => {
  await openFolder(artist, folder);
  await expect(button(artist, 'Upload')).toBeVisible();
  await expect(artist.page.getByRole('button', { name: /^Your account/ })).toContainText('Art');
  await goTo(first, '/admin');
  try {
    await choose(first, 'demo5@example.com', 'Dev');
    await expect(button(artist, 'Upload')).toHaveCount(0);
    await expect(artist.page.getByRole('button', { name: /^Your account/ })).toContainText('Dev');
    await expect(button(artist, 'Reviews')).toHaveCount(0);
    await choose(first, 'demo5@example.com', 'Lead');
    await expect(button(artist, 'Upload')).toBeVisible();
    await expect(button(artist, 'Reviews')).toBeVisible();

    // In a design file nothing that was drawn is lost.
    await goTo(artist, '/files');
    const url = await artist.createEmptyFile();
    await artist.draw('r', [100, 100], [200, 200]);
    await artist.press('c');
    await artist.click([300, 300]);
    await composer(artist).fill('Half a');
    await choose(first, 'demo5@example.com', 'Art');
    await artist.click([400, 400]);
    await artist.click([450, 420]);
    await expect(toast(artist)).toContainText('not start new ones');
    await expect(artist.layers).toHaveCount(1);
    await artist.draw('r', [250, 250], [300, 300]);
    await expect(artist.status).toHaveText('Saved');
    await artist.page.reload();
    await artist.isReady();
    await expect(artist.layers).toHaveCount(2);
    await artist.page.goto('about:blank');
    await first.page.context().request.delete(`/api/files/${url.split('/').at(-1)}`);
  } finally {
    await putBack(first, 'demo5@example.com', 'art');
  }
});

test('an admin has to confirm to stop being one, and the last one cannot', async ({ first }) => {
  await goTo(first, '/admin');
  const row = first.page.getByRole('row').filter({ hasText: 'demo1@example.com' });
  const role = row.getByRole('button', { name: /^Role of/ });
  await role.click();
  await first.page.getByRole('menuitemcheckbox', { name: /^Lead/ }).click();
  const dialog = first.page.getByRole('dialog', { name: 'Stop being an admin?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(role).toHaveText('Admin');
  await role.click();
  await first.page.getByRole('menuitemcheckbox', { name: /^Lead/ }).click();
  first.expectedProblems.push(/status of 409/);
  await dialog.getByRole('button', { name: 'Change my role' }).click();
  await expect(toast(first)).toContainText(/admin/i);
  await expect(role).toHaveText('Admin');
});
