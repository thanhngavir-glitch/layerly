import type { Locator } from '@playwright/test';
import { makeText } from '../../packages/engine/io/psd/src/samples.js';
import type { Person } from './app.js';
import { pasted } from './clipboard.js';
import { box, clickAt, expect, openInViewer, place, psd, WHITE, type Folder } from './psd.js';
import { composer, items, messages, send, stateOf, tab, test, tool } from './psd-comments.js';

const TITLE = 'Phần thưởng\nmỗi ngày';

/** The text of the range, because Firefox can give none for the selection itself. */
const marked = ({ page }: Person) =>
  page.evaluate(() => {
    const selection = document.getSelection();
    return selection?.rangeCount ? selection.getRangeAt(0).toString() : '';
  });
const notice = ({ page }: Person, text: string) =>
  page.locator('.toast').filter({ hasText: text }).last();

/** Pulls with the mouse from the start of an element to its end. */
async function pullAcross({ page }: Person, target: Locator): Promise<void> {
  // Waits until it stands still, because dialogs slide in.
  await target.hover();
  const { x, y, width, height } = (await target.boundingBox())!;
  await page.mouse.move(x + 1, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width - 1, y + height / 2, { steps: 6 });
  await page.mouse.up();
}
const menuItem = ({ page }: Person, name: string) =>
  page.getByRole('menuitem', { name, exact: true });
/** The name of an entry in the menu goes on with its keys. */
const copyEntry = ({ page }: Person) => page.getByRole('menuitem', { name: /^Copy text/ });

async function write(person: Person, at: [number, number], text: string): Promise<void> {
  await person.canvas.focus();
  await person.press('t');
  await person.click(at);
  await expect(person.page.getByLabel('Text content')).toBeFocused();
  await person.page.keyboard.insertText(text);
  await person.press('Escape');
  await expect(person.page.getByLabel('Text content')).toHaveCount(0);
  await person.press('Escape');
}

test('copied layers give their words to other programs and stay layers in Layerly', async ({
  first,
}) => {
  await first.createEmptyFile();
  await write(first, [100, 300], 'Đóng');
  await write(first, [300, 200], '100');
  await write(first, [100, 200], 'Vàng <b>');
  await first.press('ControlOrMeta+a');
  await first.press('ControlOrMeta+c');
  await expect(notice(first, '3 texts copied')).toBeVisible();
  expect(await pasted(first)).toBe('Vàng <b>\n100\nĐóng');

  await first.canvas.focus();
  await first.press('ControlOrMeta+v');
  await expect(first.layers).toHaveCount(6);

  // Another tab with another file.
  const tab = await first.page.context().newPage();
  const other = new (first.constructor as new (page: typeof tab) => Person)(tab);
  await tab.goto(new URL('/files', first.page.url()).href);
  const url = await other.createEmptyFile();
  await other.canvas.focus();
  await other.press('ControlOrMeta+v');
  await expect(other.layers).toHaveCount(3);
  await expect(other.layer('Vàng <b>')).toBeVisible();
  await expect(other.status).toHaveText('Saved');
  await tab.goto('about:blank');
  await tab.context().request.delete(new URL(url).pathname.replace('/editor/', '/api/files/'));
  await tab.close();

  // Cutting gives them away as well.
  await first.canvas.focus();
  await first.press('ControlOrMeta+a');
  await first.press('ControlOrMeta+x');
  await expect(first.layers).toHaveCount(0);
  expect((await pasted(first)).split('\n')).toHaveLength(6);
});

test('a frame gives the words in it, and a part of an edited text is copied as usual', async ({
  first,
}) => {
  await first.createEmptyFile();
  await first.draw('f', [80, 80], [500, 400]);
  await write(first, [120, 160], 'Cửa hàng');
  await write(first, [120, 260], 'Mua ngay');
  await first.layer('Frame 1').or(first.layer('Frame')).first().click();
  await first.canvas.focus();
  await first.press('ControlOrMeta+c');
  await expect(notice(first, '2 texts copied')).toBeVisible();
  expect(await pasted(first)).toBe('Cửa hàng\nMua ngay');

  // A layer without words says nothing and leaves no words behind.
  await first.draw('r', [560, 100], [620, 160]);
  await first.press('ControlOrMeta+c');
  expect(await pasted(first)).toBe('');

  // A text that is selected along with its frame is not said twice.
  await first.layer('Frame 1').or(first.layer('Frame')).first().click();
  await first.layer('Mua ngay').click({ modifiers: ['ControlOrMeta'] });
  await first.layer('Mua ngay').click({ button: 'right' });
  await copyEntry(first).click();
  await expect.poll(() => pasted(first)).toBe('Cửa hàng\nMua ngay');

  await first.canvas.focus();
  await first.press('t');
  await first.click([600, 300]);
  const field = first.page.getByLabel('Text content');
  await expect(field).toBeFocused();
  await first.page.keyboard.insertText('một hai');
  for (let count = 0; count < 3; count += 1) await first.press('Shift+ArrowLeft');
  await first.press('ControlOrMeta+c');
  expect(await pasted(first)).toBe('hai');
});

test('everybody finds "Copy text" and "Copy name" in the menus of the editor', async ({
  first,
  dev,
}) => {
  const url = await first.createEmptyFile();
  await write(first, [100, 200], 'Nhận quà');
  await expect(first.status).toHaveText('Saved');
  await dev.open(new URL(url).pathname);
  await dev.layer('Nhận quà').click({ button: 'right' });
  await copyEntry(dev).click();
  await expect(notice(dev, 'Text copied')).toBeVisible();
  expect(await pasted(dev)).toBe('Nhận quà');

  await dev.click([110, 200], { button: 'right' });
  await expect(copyEntry(dev)).toBeVisible();
  await menuItem(dev, 'Copy name').click();
  await expect(notice(dev, 'Name copied')).toBeVisible();

  await dev.page.getByRole('option', { selected: true }).click({ button: 'right' });
  await menuItem(dev, 'Copy name').click();
  await expect.poll(() => pasted(dev)).toBe('Page 1');

  await dev.page.locator('.file-head__name').click();
  const name = await dev.page.locator('.file-head__name span').innerText();
  await menuItem(dev, 'Copy name').click();
  await expect.poll(() => pasted(dev)).toBe(name);

  // Nothing to copy from a rectangle, but its colour can be taken along.
  await first.draw('r', [300, 100], [360, 160]);
  const color = await first.field('Fill hex').inputValue();
  expect(color).toMatch(/^[0-9A-F]{6}$/);
  await first.field('Fill hex').dblclick();
  await first.press('ControlOrMeta+c');
  expect(await pasted(first)).toBe(color);
  await first.layer('Rectangle').click({ button: 'right' });
  await expect(menuItem(first, 'Copy name')).toBeVisible();
  await expect(copyEntry(first)).toHaveCount(0);
  await first.press('Escape');
});

/** Like Photoshop, it gives every layer a number, which a design needs to belong to the PSD. */
const texts = (name: string) =>
  psd(name, [
    box('Back', 0, 0, 400, 300, WHITE, { id: 1 }),
    {
      ...{ id: 2, name: 'Popup' },
      children: [
        makeText(5, 'Đóng', { x: 100, y: 200, font: 'Inter' }),
        makeText(6, TITLE, { x: 100, y: 100, font: 'Inter' }, { name: 'Title' }),
      ],
    },
    makeText(7, ' ', { x: 250, y: 280, font: 'Inter' }, { name: 'Blank' }),
  ]);

/** A row of the viewer's list, opened first if it is in the group. */
async function row(person: Person, name: string): Promise<Locator> {
  const one = person.page.getByRole('treeitem', { name, exact: true });
  if ((await one.count()) === 0) {
    const group = person.page.getByRole('treeitem', { name: 'Popup', exact: true });
    await group.locator('.layer__twisty').click();
  }
  return one;
}

test('the viewer copies the words that are in the PSD', async ({ first, dev, folder }) => {
  const id = await openInViewer(first, folder, texts('words.psd'));
  await dev.page.goto(`/psd/${id}`);
  await expect(dev.canvas).toHaveAttribute('data-shows', 'layers', { timeout: 20_000 });
  const { page } = dev;
  const section = page.getByRole('region', { name: 'Text', exact: true });
  const words = section.getByRole('textbox', { name: 'Words' });

  // The keys, for a text layer that was clicked on the canvas.
  await clickAt(dev, 110, 90);
  await clickAt(dev, 110, 90, ['ControlOrMeta']);
  await clickAt(dev, 110, 90, ['ControlOrMeta']);
  await (await row(dev, 'Title')).click();
  await dev.press('ControlOrMeta+c');
  await expect(notice(dev, 'Text copied')).toBeVisible();
  expect(await pasted(dev)).toBe(TITLE);

  // A part of them from the side panel.
  await expect(words).toHaveValue(TITLE);
  await expect(words).not.toBeEditable();
  await words.focus();
  await words.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(5, 11));
  await dev.press('ControlOrMeta+c');
  expect(await pasted(dev)).toBe(TITLE.slice(5, 11));

  // The menus of the list and of the canvas.
  await (await row(dev, 'Đóng')).click({ button: 'right' });
  await copyEntry(dev).click();
  await expect.poll(() => pasted(dev)).toBe('Đóng');
  await dev.click(await place(dev, 110, 90), { button: 'right' });
  await copyEntry(dev).click();
  await expect.poll(() => pasted(dev)).toContain(TITLE);

  // A group reads from top to bottom.
  await (await row(dev, 'Popup')).click();
  await dev.canvas.focus();
  await dev.press('ControlOrMeta+c');
  await expect(notice(dev, '2 texts copied')).toBeVisible();
  expect(await pasted(dev)).toBe(`${TITLE}\nĐóng`);

  // A layer without words says so, and what was copied before stays.
  await (await row(dev, 'Blank')).click();
  await expect(section).toContainText('This layer has no readable words.');
  await dev.press('ControlOrMeta+c');
  await expect(notice(dev, 'This layer has no readable words.')).toBeVisible();
  expect(await pasted(dev)).toBe(`${TITLE}\nĐóng`);

  // Other layers have no words at all.
  await (await row(dev, 'Back')).click({ button: 'right' });
  await expect(menuItem(dev, 'Copy name')).toBeVisible();
  await expect(copyEntry(dev)).toHaveCount(0);
  await dev.press('Escape');
  await expect(section).toHaveCount(0);
});

test('the viewer tells when the words cannot be read, and reads them on the next try', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, texts('later.psd'));
  first.expectedProblems.push(/status of 500/);
  let isBroken = true;
  await first.page.route('**/texts?*', async (route) => {
    if (!isBroken) return route.continue();
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'broken', message: 'The words could not be read.' }),
    });
  });
  await (await row(first, 'Title')).click();
  const section = first.page.getByRole('region', { name: 'Text', exact: true });
  await expect(section.getByRole('alert')).toBeVisible();
  isBroken = false;
  await section.getByRole('button', { name: 'Try again' }).click();
  await expect(section.getByRole('textbox', { name: 'Words' })).toHaveValue(TITLE);
  await section.getByRole('button', { name: 'Copy text' }).click();
  await expect(notice(first, 'Text copied')).toBeVisible();
  expect(await pasted(first)).toBe(TITLE);
});

test('text layers of a PSD that was opened as a design give their words too', async ({
  first,
  folder,
}) => {
  test.setTimeout(60_000);
  await openInViewer(first, folder, texts('design.psd'));
  await first.page.getByRole('button', { name: 'Open as design file' }).click();
  await expect(first.page).toHaveURL(/\/editor\//, { timeout: 20_000 });
  await first.isReady();
  await expect(first.page.getByRole('region', { name: 'PSD', exact: true })).toBeVisible();
  // There they are pictures, so their words come from the PSD.
  await first.layer('design').click();
  await first.canvas.focus();
  await first.press('ControlOrMeta+c');
  await expect(notice(first, '2 texts copied')).toBeVisible();
  expect(await pasted(first)).toBe(`${TITLE}\nĐóng`);
});

const commented = async (person: Person, folder: Folder, text: string) => {
  await openInViewer(person, folder, texts('talk.psd'));
  await tool(person, 'Comment').click();
  await clickAt(person, 300, 60);
  await expect(composer(person)).toBeFocused();
  await send(person, text);
};

test('comments, names and sizes are marked with the mouse, and layers are copied again after that', async ({
  first,
  folder,
}) => {
  await commented(first, folder, 'Sửa lại chữ này');
  // Also while a layer is selected that has words of its own.
  await tool(first, 'Select').click();
  await (await row(first, 'Title')).click();
  const text = messages(first).first().locator('.thread__text');
  await pullAcross(first, text);
  expect(await marked(first)).toContain('Sửa lại chữ');
  await first.press('ControlOrMeta+c');
  expect(await pasted(first)).toContain('Sửa lại chữ');

  // Now a layer is what was chosen last.
  await tab(first, 'Export').click();
  await (await row(first, 'Đóng')).click();
  expect(await marked(first)).toBe('');
  await (await row(first, 'Title')).click();
  await first.press('ControlOrMeta+c');
  await expect(notice(first, 'Text copied')).toBeVisible();
  expect(await pasted(first)).toBe(TITLE);

  await pullAcross(first, first.page.locator('.selection-name__text'));
  expect(await marked(first)).toContain('Titl');

  // A size that cannot be changed can still be taken along.
  const width = first.field('Width');
  const value = await width.inputValue();
  // Playwright does not click on what cannot be changed, but people do. Twice, because Safari only
  // puts the cursor into a field on the first click.
  const { x, y } = (await width.boundingBox())!;
  await first.page.mouse.dblclick(x + 10, y + 8);
  await expect(width).toBeFocused();
  await first.press('ControlOrMeta+c');
  expect(await pasted(first)).toBe(value);
  await width.focus();
  await first.press('ArrowUp');
  await expect(width).toHaveValue(value);
  await first.page.mouse.move(x - 8, y + 8);
  await first.page.mouse.down();
  await first.page.mouse.move(x + 40, y + 8, { steps: 4 });
  await first.page.mouse.up();
  await expect(width).toHaveValue(value);

  await first.press('Escape');
  await first.canvas.focus();
  // The first one closes the comment, the next one lets go of the layer.
  await first.press('Escape');
  await expect(messages(first)).toHaveCount(0);
  await first.press('Escape');
  await pullAcross(first, first.page.locator('.viewer-facts dd').first());
  expect(await marked(first)).toContain('400');

  // The list of comments is for clicking, so its menu copies.
  await tab(first, /^Comments/).click();
  await items(first).first().click({ button: 'right' });
  await copyEntry(first).click();
  await expect(notice(first, 'Comment copied')).toBeVisible();
  await pullAcross(first, notice(first, 'Comment copied'));
  expect(await marked(first)).toContain('Comment');
  expect(await pasted(first)).toBe('Sửa lại chữ này');

  // A dialog still listens to the keys after a text in it was marked.
  await first.page.locator('.file-head__name').click();
  await menuItem(first, 'Delete…').click();
  const dialog = first.page.getByRole('dialog', { name: /Delete/ });
  await pullAcross(first, dialog.locator('.dialog__body'));
  expect(await marked(first)).not.toBe('');
  await first.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('nothing is marked by accident', async ({ first, folder }) => {
  await commented(first, folder, 'Đừng đánh dấu');
  const { page } = first;
  // Over the canvas and across the open comment.
  const [x, y] = await first.at(await place(first, 20, 280));
  const over = (await messages(first).first().locator('.thread__text').boundingBox())!;
  await tool(first, 'Hand').click();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(over.x + 40, over.y + 5, { steps: 8 });
  await page.mouse.up();
  expect(await marked(first)).toBe('');

  await tab(first, 'Export').click();
  await tool(first, 'Select').click();
  const title = await row(first, 'Title');
  await title.click();
  await pullAcross(first, title.locator('.layer__name'));
  await title.locator('.layer__name').dblclick();
  expect(await marked(first)).toBe('');

  // Headings are no texts to take along.
  await pullAcross(first, page.locator('.rp .ps__title').first());
  expect(await marked(first)).toBe('');
  await pullAcross(first, page.locator('.lp [class*="title"]').first());
  expect(await marked(first)).toBe('');

  // Pulling at a number.
  const field = page.locator('.rp .field', { has: page.getByLabel('X position', { exact: true }) });
  const lead = (await field.locator('[data-scrub]').boundingBox())!;
  const before = await first.field('X position').inputValue();
  await page.mouse.move(lead.x + 4, lead.y + 8);
  await page.mouse.down();
  await page.mouse.move(lead.x + 60, lead.y - 40, { steps: 8 });
  await page.mouse.up();
  await expect(first.field('X position')).not.toHaveValue(before);
  expect(await marked(first)).toBe('');
});

test('the page of an older version lets people take its texts along', async ({ first, folder }) => {
  await openInViewer(first, folder, texts('old.psd'));
  await first.page.locator('.file-head__name').click();
  await menuItem(first, 'Copy name').click();
  await expect.poll(() => pasted(first)).toBe('old.psd');
  await first.page.goto('/psd/reviews');
  await first.page
    .locator('.review-row', { hasText: 'old.psd' })
    .first()
    .click({ button: 'right' });
  await menuItem(first, 'Copy name').click();
  await expect(notice(first, 'Name copied')).toBeVisible();
  await expect.poll(() => pasted(first)).toBe('old.psd');

  const { id, versions } = await stateOf(first, folder);
  await first.page.goto(`/psd/${id}/versions/00000000-0000-4000-8000-000000000000`);
  await pullAcross(first, first.page.locator('.file-head__name span'));
  expect(await marked(first)).toContain('old.ps');
  const version = first.page.getByRole('button', { name: /Version 1/ });
  await version.click({ button: 'right' });
  await copyEntry(first).click();
  await expect(notice(first, 'Text copied')).toBeVisible();
  expect(await pasted(first)).toContain(`Version ${versions[0]!.number}`);
});

test('copying works on a page without the clipboard of newer browsers, or says that it did not', async ({
  first,
  folder,
}) => {
  await first.page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined }),
  );
  await openInViewer(first, folder, texts('plain.psd'));
  // The words are not there yet when they are asked for.
  await first.page.route('**/texts?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await (await row(first, 'Title')).click({ button: 'right' });
  await copyEntry(first).click();
  const offer = first.page.locator('.toast__action', { hasText: 'Copy' });
  await expect(notice(first, 'Text copied').or(offer)).toBeVisible();
  if (await offer.isVisible()) await offer.click();
  await expect(notice(first, 'Text copied')).toBeVisible();
  expect(await pasted(first)).toBe(TITLE);

  const copyLink = async () => {
    await first.page.locator('.file-head__name').click();
    await menuItem(first, 'Copy link').click();
  };
  await copyLink();
  await expect(notice(first, 'Link copied')).toBeVisible();
  expect(await pasted(first)).toBe(first.page.url());

  await first.page.evaluate(() => (document.execCommand = () => false));
  await copyLink();
  await expect(notice(first, 'The link could not be copied')).toBeVisible();
});
