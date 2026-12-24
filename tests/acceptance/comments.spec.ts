import { expect, test, type Person } from './app.js';

const pins = (person: Person) =>
  person.page.getByRole('group', { name: 'Comment pins' }).getByRole('button');
const thread = (person: Person) => person.page.getByRole('dialog', { name: 'Comment thread' });
const messages = (person: Person) => thread(person).getByRole('article');
const items = (person: Person) => person.page.locator('.comment-item');
const toast = (person: Person) => person.page.locator('.toast-host');
const menuItem = (person: Person, name: string | RegExp) =>
  person.page.getByRole('menuitem', { name });

async function comment(person: Person, at: [number, number], text: string): Promise<void> {
  await person.canvas.focus();
  await person.press('c');
  await person.click(at);
  await person.page.getByRole('textbox', { name: 'Add a comment' }).pressSequentially(text);
  await person.press('Enter');
  await expect(thread(person)).toBeVisible();
}
async function reply(person: Person, text: string): Promise<void> {
  const field = thread(person).getByRole('textbox', { name: 'Reply' });
  await field.fill(text);
  await field.press('Enter');
  await expect(field).toHaveValue('');
}
const pinPlace = async (person: Person) => {
  const [pin, canvas] = [await pins(person).first().boundingBox(), await person.canvas.boundingBox()];
  return [Math.round(pin!.x - canvas!.x), Math.round(pin!.y + pin!.height - canvas!.y)];
};
const nameOf = async (person: Person) =>
  ((await (await person.page.context().request.get('/api/auth/me')).json()) as { name: string }).name;

test('two people talk in a thread that is pinned to a layer', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.draw('r', [100, 100], [300, 300]);
  await comment(first, [150, 160], 'Nền <b>tối</b> quá?');
  await expect(messages(first)).toContainText('Nền <b>tối</b> quá?');
  expect(await pinPlace(first)).toEqual([150, 160]);

  await expect(pins(second)).toHaveCount(1);
  await pins(second).click();
  await expect(messages(second)).toHaveCount(1);
  await expect(messages(second).locator('b')).toHaveCount(0);
  await reply(second, 'Đồng ý, sáng hơn chút');
  await expect(messages(first)).toHaveCount(2);
  await expect(messages(first).last()).toContainText('Đồng ý, sáng hơn chút');
  await expect(items(first)).toContainText('1 reply');
  await expect(pins(first).locator('.count')).toHaveText('2');

  // The pin goes where the layer goes, for both.
  await first.press('Escape');
  await expect(thread(first)).toHaveCount(0);
  await first.canvas.focus();
  await first.press('Escape');
  await first.drag([200, 200], [260, 230]);
  for (const person of [first, second])
    await expect.poll(() => pinPlace(person)).toEqual([210, 190]);

  await expect(first.status).toHaveText('Saved');
  await second.page.reload();
  await second.isReady();
  await expect.poll(() => pinPlace(second)).toEqual([210, 190]);
  await pins(second).click();
  await expect(messages(second)).toHaveCount(2);
});

test('names someone, who is told about it and can go to the thread', async ({ first, second }) => {
  const [me, other] = [await nameOf(first), await nameOf(second)];
  const url = await first.createEmptyFile();
  // The sample people get notifications from other runs too, so this file has its own name.
  const fileName = `Talk ${crypto.randomUUID().slice(0, 8)}`;
  const file = `/api/files/${url.split('/').pop()}`;
  await first.page.context().request.patch(file, { data: { name: fileName } });
  await first.canvas.focus();
  await first.press('c');
  await first.click([200, 200]);
  const field = first.page.getByRole('textbox', { name: 'Add a comment' });
  await field.pressSequentially(`Xem giúp @${other.slice(0, 3)}`);
  await expect(first.page.getByRole('option', { name: other })).toBeVisible();
  await first.press('Enter');
  await expect(field).toHaveValue(`Xem giúp @${other} `);
  await field.pressSequentially('nhé');
  await first.press('Enter');
  await expect(messages(first).locator('.mention')).toHaveText(`@${other}`);

  // Outside of a file there is no live connection. Coming back to the window asks again.
  await second.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const bell = second.page.getByRole('button', { name: /^Notifications, \d+ unread$/ });
  await bell.click();
  await menuItem(second, new RegExp(`${me} mentioned you in ${fileName}`)).click();
  await second.isReady();
  await expect(messages(second)).toContainText('Xem giúp');
  await expect(second.page).toHaveURL(url);

  // A reply is announced where the other person works, unless the thread is open there.
  await first.page.getByRole('button', { name: 'Close' }).click();
  await reply(second, 'Xong rồi');
  await expect(toast(first)).toContainText(`${other} replied`);
  await toast(first).getByRole('button', { name: 'View' }).click();
  await expect(messages(first)).toHaveCount(2);
  await reply(first, 'Cảm ơn');
  await expect(messages(second)).toHaveCount(3);
  await expect(toast(second)).not.toContainText(`replied in ${fileName}`);
});

test('changes and deletes only what someone wrote themselves', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await comment(second, [200, 200], 'Chào');
  await reply(second, 'Tôi quên');
  await pins(first).click();
  await reply(first, 'Ý kiến');
  await expect(messages(second)).toHaveCount(3);

  const options = messages(second).getByRole('button', { name: 'Comment options' });
  await expect(options).toHaveCount(2);
  await options.first().click();
  await menuItem(second, 'Edit').click();
  const field = second.page.getByRole('textbox', { name: 'Edit comment' });
  await field.fill('Chào mọi người');
  await field.press('Enter');
  await expect(messages(first).first()).toContainText('Chào mọi người');
  await expect(messages(first).first()).toContainText('edited');
  await options.last().click();
  await menuItem(second, 'Delete…').click();
  await second.page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(messages(first)).toHaveCount(2);
  await thread(second).getByRole('button', { name: 'More' }).click();
  await expect(menuItem(second, 'Delete thread…')).toBeDisabled();
  await second.press('Escape');

  // The first person is an admin.
  await thread(first).getByRole('button', { name: 'More' }).click();
  await menuItem(first, 'Delete thread…').click();
  await first.page.getByRole('button', { name: 'Delete', exact: true }).click();
  for (const person of [first, second]) {
    await expect(thread(person)).toHaveCount(0);
    await expect(pins(person)).toHaveCount(0);
  }
});

test('resolves, filters, searches and hides comments', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await comment(first, [150, 150], 'Nút quá nhỏ');
  await first.press('Escape');
  await comment(first, [350, 250], 'Màu đẹp');
  await expect(pins(second)).toHaveCount(2);
  await thread(first).getByRole('button', { name: 'Resolve thread' }).click();
  await expect(items(first)).toHaveCount(1);
  await expect(pins(second)).toHaveCount(1);

  const filter = async (label: string) => {
    await first.page.getByRole('button', { name: 'Filter comments' }).click();
    await first.page.getByRole('menuitemcheckbox', { name: label, exact: true }).click();
  };
  await filter('Resolved');
  await expect(items(first)).toHaveText(/Màu đẹp/);
  await items(first).click();
  await thread(first).getByRole('button', { name: 'Reopen thread' }).click();
  await expect(items(first)).toHaveCount(0);
  await expect(pins(second)).toHaveCount(2);
  await filter('All');
  await expect(items(first)).toHaveCount(2);
  await first.page.getByRole('button', { name: 'Search comments' }).click();
  await first.page.getByRole('searchbox', { name: 'Search in comments' }).fill('nhỏ');
  await expect(items(first)).toHaveText(/Nút quá nhỏ/);

  await second.canvas.focus();
  await second.press('Shift+c');
  await expect(pins(second)).toHaveCount(0);
  await second.page.reload();
  await second.isReady();
  await expect(pins(second)).toHaveCount(0);
  await second.canvas.focus();
  await second.press('Shift+c');
  await expect(pins(second)).toHaveCount(2);
});

test('keeps comments apart from undo, copies and deleted layers', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.draw('r', [100, 100], [300, 300]);
  await comment(first, [150, 160], 'Ở đây');
  await first.press('Escape');
  await first.canvas.focus();
  await first.press('Escape');
  await first.click([250, 250]);
  await first.press('ControlOrMeta+d');
  await expect(first.layers).toHaveCount(2);
  await expect(pins(first)).toHaveCount(1);
  await first.press('ControlOrMeta+z');
  await first.press('ArrowRight');
  await expect.poll(() => pinPlace(second)).toEqual([151, 160]);

  await first.press('Delete');
  await expect(first.layers).toHaveCount(0);
  await second.page.waitForTimeout(1500);
  await second.page.reload();
  await second.isReady();
  expect(await pinPlace(second)).toEqual([151, 160]);
  await pins(second).click();
  await expect(thread(second)).toContainText('The layer this was pinned to was deleted.');
  // Undo brings the layer back, and the pin follows it again.
  await first.press('ControlOrMeta+z');
  await expect(first.layers).toHaveCount(1);
  await expect(thread(second)).not.toContainText('was deleted');
  await first.layer('Rectangle').click();
  await first.canvas.focus();
  await first.press('Shift+ArrowDown');
  await expect.poll(() => pinPlace(second)).toEqual([151, 170]);
});
