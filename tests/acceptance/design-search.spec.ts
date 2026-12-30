import type { Locator } from '@playwright/test';
import { expect, test, type Person } from './app.js';

const field = (person: Person) => person.page.getByRole('combobox', { name: 'Find text and layers' });
const results = (person: Person) => person.page.getByRole('listbox', { name: 'Results' });
const hits = (person: Person) => results(person).getByRole('option');
const count = (person: Person) => person.page.getByRole('status', { name: 'Results' });
const active = (person: Person) => results(person).getByRole('option', { selected: true });
const marks = (row: Locator) => row.locator('mark').allTextContents();

async function write(person: Person, words: string, at: [number, number]): Promise<void> {
  await person.canvas.focus();
  await person.press('t');
  await person.click(at);
  await person.page.keyboard.insertText(words);
  await person.press('Escape');
  await person.press('Escape');
}
async function rename(person: Person, from: string, to: string): Promise<void> {
  await person.layer(from).first().dblclick();
  await person.page.getByLabel('Layer name').fill(to);
  await person.press('Enter');
  await expect(person.layer(to)).toBeVisible();
}
const pageRow = (person: Person, name: string) =>
  person.page.getByRole('listbox', { name: 'Pages' }).getByRole('option', { name, exact: true });
async function find(person: Person, words: string): Promise<void> {
  await person.press('ControlOrMeta+f');
  await expect(field(person)).toBeFocused();
  await field(person).fill(words);
}
/** The colour in the middle of the canvas, where a layer is put that was out of view. */
const colorInMiddle = async (person: Person) => {
  const { width, height } = (await person.canvas.boundingBox())!;
  return person.colorAt([Math.round(width / 2), Math.round(height / 2)]);
};

test('Vietnamese text is found on every page and Enter goes from one result to the next', async ({
  first,
}) => {
  await first.createEmptyFile();
  await first.draw('f', [60, 60], [460, 360]);
  await write(first, 'Danh sách Nhiệm vụ ngày', [100, 120]);
  await first.layer('Frame').first().locator('.layer__twisty').click();
  await expect(first.layers).toHaveCount(1);
  await first.page.getByRole('button', { name: 'Add new page' }).click();
  await expect(first.layers).toHaveCount(0);
  await write(first, 'Đường tới nhiệm vụ', [300, 300]);

  await find(first, 'nhiem vu');
  await expect(count(first)).toHaveText('1 of 2');
  await expect(results(first).locator('.find__page')).toHaveText([/^Page 2/, /^Page 1/]);
  await expect(hits(first).nth(0)).toContainText('Đường tới nhiệm vụ');
  expect(await marks(hits(first).nth(0))).toContain('nhiệm vụ');
  expect(await marks(hits(first).nth(1))).toContain('Nhiệm vụ');
  await expect(hits(first).nth(1).getByRole('img', { name: 'Text' })).toBeVisible();

  await first.press('Enter');
  await expect(pageRow(first, 'Page 2')).toHaveAttribute('aria-current', 'true');
  await expect(first.layers).toHaveCount(1);
  await first.press('Enter');
  await expect(count(first)).toHaveText('2 of 2');
  await expect(pageRow(first, 'Page 1')).toHaveAttribute('aria-current', 'true');
  // The frame around the text was closed in the layer list.
  await expect(first.layers).toHaveCount(2);
  await expect(first.layers.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(first.layers.nth(1)).toHaveAttribute('aria-level', '2');
  await first.press('Shift+Enter');
  await expect(pageRow(first, 'Page 2')).toHaveAttribute('aria-current', 'true');

  await field(first).fill('duong');
  await expect(hits(first)).toHaveCount(1);
  expect(await marks(hits(first).first())).toContain('Đường');
  await field(first).fill('khong co');
  await expect(first.page.getByText('No text or layer here has “khong co” in it.')).toBeVisible();
  await expect(count(first)).toHaveText('None');

  await first.press('Escape');
  await expect(field(first)).toHaveCount(0);
  await expect(first.canvas).toBeFocused();
});

test('the magnifier finds layers by name, and says which are hidden or locked', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('r', [80, 80], [160, 140]);
  await rename(first, 'Rectangle', 'Gold plate');
  await first.draw('o', [200, 80], [260, 140]);
  await rename(first, 'Ellipse', 'Gold coin');
  await first.layer('Gold plate').hover();
  await first.layer('Gold plate').getByRole('button', { name: 'Hide' }).click();
  await first.layer('Gold coin').hover();
  await first.layer('Gold coin').getByRole('button', { name: 'Lock' }).click();

  await first.page.getByRole('button', { name: 'Find text and layers' }).click();
  await expect(field(first)).toBeFocused();
  await field(first).fill('GOLD');
  await expect(hits(first)).toHaveCount(2);
  const [coin, plate] = [hits(first).nth(0), hits(first).nth(1)];
  await expect(coin.getByRole('img', { name: 'Ellipse' })).toBeVisible();
  await expect(coin.getByRole('img', { name: 'Locked' })).toBeVisible();
  await expect(coin.getByRole('img', { name: 'Hidden' })).toHaveCount(0);
  await expect(plate.getByRole('img', { name: 'Hidden' })).toBeVisible();
  expect(await marks(plate)).toEqual(['Gold']);

  await expect(active(first)).toContainText('Gold coin');
  await first.press('ArrowDown');
  await expect(active(first)).toContainText('Gold plate');
  await first.press('ArrowUp');
  await plate.click();
  expect(await first.selected()).toEqual(['Gold plate']);
  // The field keeps the focus, so that Enter goes on from there.
  await first.press('Enter');
  await expect.poll(() => first.selected()).toEqual(['Gold coin']);
});

test('a result far away comes into view, and its parents open again', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('f', [60, 60], [360, 260]);
  await first.canvas.focus();
  await first.press('r');
  await first.drag([100, 100], [160, 160]);
  await first.fill('Fill hex', 'E63946');
  await rename(first, 'Rectangle', 'Treasure');
  await first.layer('Frame').click();
  await first.fill('X position', '20000');
  await first.fill('Y position', '9000');
  await first.canvas.focus();
  await first.press('Escape');
  const closeAndFind = async () => {
    await first.layer('Frame').locator('.layer__twisty').click();
    await expect(first.layer('Treasure')).toHaveCount(0);
    await find(first, 'treasure');
    await first.press('Enter');
    await expect(first.layer('Treasure')).toHaveAttribute('aria-selected', 'true');
  };
  expect(await colorInMiddle(first)).not.toEqual([230, 57, 70]);
  await closeAndFind();
  await expect.poll(() => colorInMiddle(first)).toEqual([230, 57, 70]);
  // Its layer is still selected now.
  await closeAndFind();
});

test('the words of an instance are found, also those that only it has', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('f', [100, 100], [300, 180]);
  await write(first, 'Chơi ngay', [120, 120]);
  await first.layer('Frame').click();
  await first.canvas.focus();
  await first.press('ControlOrMeta+Alt+k');
  await rename(first, 'Frame', 'Button');
  await first.page.keyboard.down('Alt');
  await first.drag([280, 170], [280, 470]);
  await first.page.keyboard.up('Alt');
  await find(first, 'choi');
  await expect(hits(first)).toHaveCount(2);
  await expect(hits(first).filter({ hasText: 'in Button' })).toHaveCount(1);

  // The text of the instance gets words of its own.
  await hits(first).filter({ hasText: 'in Button' }).click();
  await first.press('Escape');
  await first.press('Enter');
  await first.page.keyboard.insertText('Nhận thưởng');
  await first.press('Escape');
  await find(first, 'thuong');
  await expect(hits(first)).toHaveCount(1);
  await first.press('Enter');
  await expect(first.layers.and(first.page.locator('[aria-selected=true]'))).toHaveAttribute(
    'data-type',
    'text',
  );
  await field(first).fill('choi');
  await expect(hits(first)).toHaveCount(1);
});

test('results follow what somebody else writes', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await find(first, 'phan thuong');
  await expect(count(first)).toHaveText('None');
  await write(second, 'Phần thưởng tuần', [300, 200]);
  await expect(hits(first)).toHaveCount(1);
  expect(await marks(hits(first).first())).toContain('Phần thưởng');
});

test('the shortcut works from other fields and the actions list, and pages keep their own search', async ({
  first,
}) => {
  await first.createEmptyFile();
  await first.draw('r', [80, 80], [160, 140]);
  await first.field('X position').focus();
  await first.press('ControlOrMeta+f');
  await expect(field(first)).toBeFocused();
  // Again from the field itself: what was typed is ready to be replaced.
  await first.page.keyboard.type('rect');
  await first.press('ControlOrMeta+f');
  await first.page.keyboard.type('ell');
  await expect(field(first)).toHaveValue('ell');
  await first.press('Escape');

  await first.press('ControlOrMeta+\\');
  await first.press('ControlOrMeta+k');
  await first.page.getByLabel('Search actions and tools').fill('find text');
  await first.press('Enter');
  await expect(field(first)).toBeFocused();
  await first.press('Escape');

  await first.page.getByRole('button', { name: 'Add new page' }).click();
  await first.page.getByRole('button', { name: 'Search pages' }).click();
  await first.page.getByRole('searchbox', { name: 'Search pages' }).fill('page 1');
  await first.press('Enter');
  await expect(pageRow(first, 'Page 1')).toHaveAttribute('aria-current', 'true');
});

test('the shortcut opens nothing behind a dialog, and works again after it', async ({ first }) => {
  const { page } = first;
  await first.createEmptyFile();
  await first.canvas.focus();
  await first.press('c');
  await first.click([300, 300]);
  await page.getByRole('textbox', { name: 'Add a comment' }).fill('Hello');
  await first.press('Enter');
  const thread = page.getByRole('dialog', { name: 'Comment thread' });
  const question = page.getByRole('dialog', { name: 'Delete thread' });
  const ask = async () => {
    await thread.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Delete thread…' }).click();
    await expect(question).toBeVisible();
  };
  await ask();
  await first.press('ControlOrMeta+f');
  // Escape still belongs to the dialog, and nothing has come up behind it.
  await first.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(field(first)).toHaveCount(0);

  // The window of the thread is not a dialog that covers the rest.
  await find(first, 'hello');
  await ask();
  await first.press('ControlOrMeta+f');
  await expect(field(first)).toBeVisible();
  await expect(field(first)).not.toBeFocused();
  await first.press('Escape');
  await expect(question).toHaveCount(0);
  await first.press('ControlOrMeta+f');
  await expect(field(first)).toBeFocused();
});
