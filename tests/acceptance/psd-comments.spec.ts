import type { Route } from '@playwright/test';
import { makeHeader } from '../../packages/engine/io/psd/src/samples.js';
import {
  button,
  chip,
  composer,
  items,
  messages,
  open,
  pins,
  pointOf,
  reply,
  resolved,
  save,
  send,
  shade,
  started,
  stateOf,
  tab,
  test,
  thread,
  tool,
  uploaded,
} from './psd-comments.js';
import {
  card,
  clickAt,
  downloaded,
  expect,
  exportButton,
  layersAreDrawn,
  openFolder,
  place,
} from './psd.js';

const SLOW = { timeout: 20_000 };

test('a lead pins a comment on the file, and the artist answers with a new version of it', async ({
  lead,
  artist,
  dev,
  folder,
}) => {
  test.setTimeout(90_000);
  await uploaded(artist, folder);
  const before = await stateOf(artist, folder);
  const { id } = before;
  await openFolder(lead, folder);
  await card(lead, 'a.psd').dblclick();
  await layersAreDrawn(lead);
  await expect(tab(lead, 'Export')).toHaveAttribute('aria-selected', 'true');
  await open(artist, id);
  await tab(artist, 'Comments').click();
  await expect(items(artist)).toHaveCount(0);

  await lead.press('c');
  await expect(tool(lead, 'Comment')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(lead, 'Comments')).toHaveAttribute('aria-selected', 'true');
  await clickAt(lead, 300, 200);
  await send(lead, 'Sáng hơn một chút nhé');
  await expect(pins(lead)).toHaveCount(1);
  expect(await pointOf(lead, pins(lead))).toEqual([300, 200]);
  expect(await lead.selected()).toEqual([]);

  // The other one is on the same page and only has to look.
  await expect(pins(artist)).toHaveCount(1);
  expect(await pointOf(artist, pins(artist))).toEqual([300, 200]);
  await expect(tab(artist, 'Comments')).toContainText('1');
  await expect(tool(artist, 'Comment')).toHaveCount(0);
  await pins(artist).click();
  await expect(messages(artist)).toContainText('Sáng hơn một chút nhé');
  await reply(artist, 'Dạ, em sửa ngay');
  await expect(messages(lead)).toHaveCount(2);
  expect(await stateOf(artist, folder)).toEqual(before);

  await save(artist, id);
  for (const person of [lead, artist]) {
    await expect(pins(person)).toContainText('Version 1', SLOW);
    await layersAreDrawn(person);
    expect(await pointOf(person, pins(person))).toEqual([300, 200]);
    await expect(items(person)).toContainText('Version 1');
    // Whoever was reading it goes on with that.
    await expect(messages(person)).toHaveCount(2);
  }
  // What is left to do from an earlier version is also what somebody who comes now sees first.
  await open(dev, id);
  await expect(tab(dev, 'Comments')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(dev, 'Comments')).toContainText('1');
  await expect(pins(dev)).toContainText('Version 1');
  await button(artist, 'Resolve thread').click();
  await expect(artist.page.getByText('Thread resolved')).toBeVisible();
  for (const person of [lead, artist]) {
    await expect(pins(person)).toHaveClass(/is-resolved/);
    await expect(items(person)).toContainText('Resolved');
    await expect(tab(person, 'Comments')).not.toContainText('1');
  }

  await open(dev, id);
  await expect(tab(dev, 'Export')).toHaveAttribute('aria-selected', 'true');
  // It was done before this person came.
  await expect(pins(dev)).toHaveCount(0);
  await tool(dev, 'Comment').click();
  await clickAt(dev, 100, 100);
  await send(dev, 'Kích thước này có đúng không?');
  await expect(pins(artist).filter({ hasNotText: 'Version 1' })).toHaveCount(1);
  await expect(items(lead)).toHaveText([/Kích thước này/, /Sáng hơn/]);
  await expect(tab(lead, 'Comments')).toContainText('1');
});

test('a comment stays with the version somebody was looking at while they wrote it', async ({
  lead,
  artist,
  folder,
}) => {
  test.setTimeout(60_000);
  await uploaded(artist, folder);
  const { id } = await stateOf(artist, folder);
  await open(lead, id);
  await lead.press('c');
  await clickAt(lead, 120, 60);
  await composer(lead).pressSequentially('Viết dở');
  await save(artist, id);
  const show = button(lead, 'Show new version');
  await expect(show).toBeVisible(SLOW);
  await expect(composer(lead)).toHaveValue('Viết dở');
  await composer(lead).pressSequentially(' rồi viết tiếp');
  // Everybody, also this page, hears about the comment before the answer to it is here.
  const late = async (route: Route) => {
    const response = await route.fetch();
    await lead.page.waitForTimeout(1000);
    await route.fulfill({ response });
  };
  await lead.page.route(/\/versions\/[^/]+\/comments$/, late, { times: 1 });
  await lead.press('Enter');

  // It is sent for what the person saw, and then the page goes on to the new version.
  await expect(pins(lead)).toContainText('Version 1', SLOW);
  await expect(show).toHaveCount(0);
  await expect(messages(lead)).toContainText('Viết dở rồi viết tiếp');
  await expect(tool(lead, 'Comment')).toHaveAttribute('aria-pressed', 'true');
  const threads = async () => {
    const answer = await lead.page.context().request.get(`/api/psds/${id}/comments`);
    const { threads: all, versions } = await answer.json();
    return all.map(({ versionId, comments: [first] }: any) => [
      versions.find((version: any) => version.id === versionId).number,
      first.body,
    ]);
  };
  expect(await threads()).toEqual([[1, 'Viết dở rồi viết tiếp']]);

  // Whoever goes to the new version first has the text there, and puts it where it belongs.
  await layersAreDrawn(lead);
  await lead.press('Escape');
  await clickAt(lead, 200, 200);
  await composer(lead).pressSequentially('Để lại');
  await save(artist, id, shade('a.psd', 200));
  await expect(show).toBeVisible(SLOW);
  await show.click();
  await expect(composer(lead)).toHaveCount(0);
  await layersAreDrawn(lead);
  await clickAt(lead, 210, 200);
  await expect(composer(lead)).toHaveValue('Để lại');
  await lead.press('Enter');
  await expect(pins(lead)).toHaveCount(2);
  expect(await threads()).toEqual([
    [1, 'Viết dở rồi viết tiếp'],
    [3, 'Để lại'],
  ]);
});

test('pins and layers do not get into each other’s way', async ({ lead, artist, folder }) => {
  test.setTimeout(60_000);
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  await open(lead, id);
  await tab(lead, 'Export').click();
  const exported = async () => (await downloaded(lead, () => exportButton(lead).click())).bytes;
  const clean = await exported();
  // On the layer that a drag would move.
  await started(lead, id, versions[0]!.id, 'Đây', { x: 0.25, y: 0.35 });
  await expect(pins(lead)).toHaveCount(1);
  expect((await exported()).equals(clean)).toBe(true);

  const middle = async () => {
    const { x, y, width, height } = (await pins(lead).boundingBox())!;
    return [x + width / 2, y + height / 2] as const;
  };
  const [x, y] = await middle();
  await lead.page.mouse.move(x, y);
  await lead.page.mouse.down();
  await lead.page.mouse.move(x + 60, y + 40, { steps: 5 });
  await lead.page.mouse.up();
  expect(await lead.selected()).toEqual([]);
  await expect(lead.page.getByTestId('selection-size')).toHaveCount(0);
  await pins(lead).click();
  await expect(messages(lead)).toContainText('Đây');
  expect(await lead.selected()).toEqual([]);

  // Next to the pin everything is as it was.
  await clickAt(lead, 120, 120);
  await expect.poll(() => lead.selected()).toEqual(['Mark']);
  await lead.drag(await place(lead, 120, 120), await place(lead, 220, 180));
  await expect(lead.page.getByText('Arrangement changed')).toBeVisible();
  expect(await pointOf(lead, pins(lead))).toEqual([100, 105]);
  await lead.layer('Mark').getByRole('button', { name: 'Hide Mark' }).click();
  await expect(pins(lead)).toHaveCount(1);

  // Escape goes back one step at a time.
  await lead.canvas.focus();
  await lead.press('c');
  await lead.press('Escape');
  await expect(thread(lead)).toHaveCount(0);
  await expect(tool(lead, 'Comment')).toHaveAttribute('aria-pressed', 'true');
  await lead.press('Escape');
  await expect(tool(lead, 'Select')).toHaveAttribute('aria-pressed', 'true');
  expect(await lead.selected()).toEqual(['Mark']);
  await lead.press('Escape');
  await expect.poll(() => lead.selected()).toEqual([]);

  await lead.press('Shift+C');
  await expect(pins(lead)).toHaveCount(0);
  await lead.press('Shift+C');
  await expect(pins(lead)).toHaveCount(1);

  // The pin stays on its pixel while the picture moves, also when the wheel is above the pin.
  const [atX, atY] = await middle();
  await lead.page.mouse.move(atX, atY);
  await lead.page.mouse.wheel(30, 20);
  await expect.poll(async () => Math.round((await middle())[0] - atX)).toBe(-30);
  expect(Math.round((await middle())[1] - atY)).toBe(-20);
  await lead.press('Shift+1');
  await expect.poll(() => pointOf(lead, pins(lead))).toEqual([100, 105]);

  // With the comment tool a drag moves the picture, and a click next to it starts nothing.
  await lead.press('c');
  await lead.drag(await place(lead, 200, 200), await place(lead, 260, 230));
  await expect.poll(() => pointOf(lead, pins(lead))).toEqual([160, 135]);
  await lead.click([20, 20]);
  await expect(composer(lead)).toHaveCount(0);
  expect(await lead.selected()).toEqual([]);
});

test('a comment is found from the bell, a link and the list', async ({ lead, artist, folder }) => {
  test.setTimeout(60_000);
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  const first = await started(lead, id, versions[0]!.id, 'Từ chuông', { x: 0.9, y: 0.9 });
  await expect(chip(artist)).toHaveText('1 unresolved');
  await save(artist, id);
  await artist.page.getByRole('button', { name: /^Notifications, \d+ unread$/ }).click();
  await artist.page
    .getByRole('menuitem', { name: /commented on version 1 of a\.psd/ })
    .first()
    .click();
  await expect(messages(artist)).toContainText('Từ chuông', SLOW);
  await expect(artist.page).toHaveURL(new RegExp(`/psd/${id}$`));
  await layersAreDrawn(artist);
  await expect(pins(artist)).toContainText('Version 1');
  await button(artist, 'Close').click();

  // The list brings a pin back that is out of sight.
  await expect.poll(() => pointOf(artist, pins(artist))).toEqual([360, 270]);
  await artist.canvas.hover();
  await artist.page.mouse.wheel(1500, 0);
  const canvas = (await artist.canvas.boundingBox())!;
  const isInView = async () => {
    const pin = (await pins(artist).boundingBox())!;
    return pin.x > canvas.x && pin.x < canvas.x + canvas.width;
  };
  await expect.poll(isInView).toBe(false);
  await items(artist).click();
  await expect(messages(artist)).toBeVisible();
  await expect.poll(isInView).toBe(true);

  // What is done in an older version is looked at there, and the way back is clear.
  await resolved(artist, id, first);
  await open(lead, id);
  await tab(lead, 'Comments').click();
  await expect(items(lead)).toHaveCount(0);
  await lead.page.goto(`/psd/${id}?thread=${first}`);
  await expect(messages(lead)).toContainText('Từ chuông', SLOW);
  await expect(lead.page).toHaveURL(new RegExp(`/versions/${versions[0]!.id}$`));
  await expect(lead.page.getByText('This is version 1, not the newest one.')).toBeVisible();
  await button(lead, 'Open the file').click();
  await expect(lead.page).toHaveURL(new RegExp(`/psd/${id}$`));
  await layersAreDrawn(lead);

  await lead.page.goto(`/psd/${id}?thread=00000000-0000-4000-8000-000000000000`);
  await expect(lead.page.getByText('This comment is not there any more.')).toBeVisible(SLOW);
  // Safari reports what it has to give up when a page closes while it is still loading.
  await layersAreDrawn(lead);
});

test('people who only answer can read and resolve everything but start nothing', async ({
  lead,
  artist,
  folder,
}) => {
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  await open(lead, id, '?comments');
  await expect(lead.page).toHaveURL(new RegExp(`/psd/${id}$`));
  await button(lead, 'Add a general comment').click();
  await send(lead, 'Đẹp lắm');
  await expect(items(lead)).toContainText('General comment');
  await expect(pins(lead)).toHaveCount(0);

  await expect(chip(artist)).toHaveText('1 unresolved');
  await card(artist, 'a.psd').dblclick();
  await layersAreDrawn(artist);
  await expect(tab(artist, /^Comments/)).toHaveAttribute('aria-selected', 'true');
  await expect(items(artist)).toContainText('Đẹp lắm');
  await expect(button(artist, 'Add a general comment')).toHaveCount(0);
  await expect(tool(artist, 'Comment')).toHaveCount(0);
  await expect(artist.page.getByTestId('right-panel')).toContainText('not start new ones');
  await artist.canvas.focus();
  await artist.press('c');
  await expect(artist.page.locator('.toast')).toContainText('not start new ones');
  await clickAt(artist, 200, 200);
  await expect(composer(artist)).toHaveCount(0);
  await expect.poll(() => artist.selected()).toEqual(['Only']);
  const refused = await artist.page
    .context()
    .request.post(`/api/psds/${id}/versions/${versions[0]!.id}/comments`, {
      data: { body: 'Hi', mentions: [] },
    });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error).toBe('cannot_start_comments');

  await items(artist).click();
  await reply(artist, 'Cảm ơn');
  await expect(items(lead)).toContainText('1 reply');
  // They cannot delete what somebody else wrote, but a lead can.
  await thread(artist).getByRole('button', { name: 'More' }).click();
  await expect(artist.page.getByRole('menuitem', { name: 'Delete thread…' })).toBeDisabled();
  await artist.press('Escape');
  await messages(lead).first().getByRole('button', { name: 'Comment options' }).click();
  await lead.page.getByRole('menuitem', { name: 'Edit' }).click();
  await lead.page.getByRole('textbox', { name: 'Edit comment' }).fill('Đẹp lắm rồi');
  await lead.press('Enter');
  await expect(messages(artist).first()).toContainText('Đẹp lắm rồi');
  await thread(lead).getByRole('button', { name: 'More' }).click();
  await lead.page.getByRole('menuitem', { name: 'Delete thread…' }).click();
  await button(lead, 'Delete').click();
  await expect(items(lead)).toHaveCount(0);
  await expect(artist.page.getByText('This comment is not there any more.')).toBeVisible();
  await expect(thread(artist)).toHaveCount(0);
});

test('what is resolved is faded, comes last and never covers what is left to do', async ({
  lead,
  artist,
  folder,
  browserName,
}) => {
  test.setTimeout(60_000);
  // Safari only goes to buttons with this key, unless the person changes a setting of the system.
  const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  const comment = (text: string, x: number, y: number) =>
    started(lead, id, versions[0]!.id, text, { x, y });
  await comment('First', 0.5, 0.5);
  await comment('Second', 0.8, 0.3);
  // It would cover the first one if it was not resolved.
  await comment('Third', 0.5, 0.53);
  await open(lead, id);
  await open(artist, id);
  await expect(items(lead)).toHaveText([/Third/, /Second/, /First/]);
  await expect(pins(artist)).toHaveCount(3);
  await items(lead).filter({ hasText: 'Third' }).click();
  await button(lead, 'Resolve thread').click();
  await expect(lead.page.locator('.toast')).toContainText('Thread resolved');
  await expect(thread(lead)).toHaveCount(0);
  for (const person of [lead, artist]) {
    await expect(items(person)).toHaveText([/Second/, /First/, /Third/]);
    await expect(items(person).last()).toContainText('Resolved');
    await expect(pins(person)).toHaveCount(3);
    const faded = pins(person).and(person.page.locator('.is-resolved'));
    await expect(faded).toHaveCount(1);
    await person.page.mouse.move(5, 5);
    await expect(faded.locator('.avatar')).toHaveCSS('opacity', '0.4');
    // Where both are, the open one gets the click.
    const all = await pins(person).evaluateAll((every) =>
      every.map((each) => ({
        thread: (each as HTMLElement).dataset.thread,
        box: each.getBoundingClientRect().toJSON(),
      })),
    );
    const done = (await faded.boundingBox())!;
    const near = all.find(({ box }) => box.x === done.x && box.y !== done.y)!.box;
    const y = (Math.max(near.y, done.y) + Math.min(near.y, done.y) + near.height) / 2;
    await person.page.mouse.click(near.x + near.width / 2, y);
    await expect(messages(person)).toContainText('First');
    await button(person, 'Close').click();
    await faded.focus();
    await person.press(`Shift+${next}`);
    await person.press(next);
    await expect(faded.locator('.avatar')).toHaveCSS('opacity', '1');
  }
  await expect(tab(lead, 'Comments')).toContainText('2');

  const filter = async (name: string) => {
    await button(lead, 'Filter comments').click();
    await lead.page.getByRole('menuitemcheckbox', { name, exact: true }).click();
  };
  await filter('Unresolved');
  await expect(items(lead)).toHaveCount(2);
  await expect(pins(lead)).toHaveCount(2);
  await filter('Resolved');
  await expect(items(lead)).toHaveText([/Third/]);
  await filter('All');
  await items(artist).last().click();
  await button(artist, 'Reopen thread').click();
  await expect(items(lead)).toHaveText([/Third/, /Second/, /First/]);
  await expect(lead.page.locator('.pin.is-resolved')).toHaveCount(0);
});

test('comments stay readable without a picture, and without a place in one of another size', async ({
  lead,
  artist,
  folder,
}) => {
  test.setTimeout(60_000);
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  await started(lead, id, versions[0]!.id, 'Chỗ này', { x: 0.5, y: 0.5 });
  await open(lead, id);
  await expect(pins(lead)).toHaveCount(1);

  await save(artist, id, shade('a.psd', 250, 420));
  await expect(items(lead)).toContainText('Version 1 · The picture had another size', SLOW);
  await layersAreDrawn(lead);
  await expect(pins(lead)).toHaveCount(0);
  await items(lead).click();
  await expect(messages(lead)).toContainText('Chỗ này');
  await button(lead, 'Close').click();

  await save(artist, id, { name: 'a.psd', buffer: Buffer.from(makeHeader(300_000, 300_000)) });
  await expect(lead.page.getByText('This file could not be processed')).toBeVisible(SLOW);
  await expect(items(lead)).toContainText('Chỗ này');
  await items(lead).click();
  await reply(lead, 'Vẫn trả lời được');
  await button(lead, 'Close').click();
  await button(lead, 'Add a general comment').click();
  await send(lead, 'File này hỏng rồi');
  await expect(items(lead)).toHaveText([/File này hỏng rồi/, /Chỗ này/]);
  await save(artist, id, shade('a.psd', 180));
  await layersAreDrawn(lead);
  await expect(pins(lead)).toHaveCount(1);
});
