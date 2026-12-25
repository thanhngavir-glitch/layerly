import type { Locator } from '@playwright/test';
import type { Person } from './app.js';
import {
  BLUE,
  box,
  card,
  expect,
  expectReady,
  goTo,
  openFolder,
  psd,
  test as base,
  upload,
  type Folder,
} from './psd.js';

/** What the sample people are: the third one leads, the fifth one draws. */
const test = base.extend<{ lead: Person; artist: Person }>({
  lead: async ({ visit }, use) => use(await visit({ signInAs: 3 })),
  artist: async ({ visit }, use) => use(await visit({ signInAs: 5 })),
});

const picture = ({ page }: Person) => page.getByTestId('review-picture').getByRole('img');
const pins = ({ page }: Person) =>
  page.getByRole('group', { name: 'Comment pins' }).getByRole('button');
const items = ({ page }: Person) => page.locator('.comment-item');
const versionRows = ({ page }: Person) =>
  page.getByRole('list', { name: 'Versions' }).getByRole('button');
const thread = ({ page }: Person) => page.getByRole('region', { name: 'Comment thread' });
const messages = (person: Person) => thread(person).getByRole('article');
const composer = ({ page }: Person) => page.getByRole('textbox', { name: 'Add a comment' });
const button = ({ page }: Person, name: string) => page.getByRole('button', { name, exact: true });
const chip = (person: Person, name = 'a.psd') => card(person, name).locator('.comment-count');

async function clickPicture(person: Person, x: number, y: number): Promise<void> {
  await expect(picture(person)).toBeVisible();
  const area = (await picture(person).boundingBox())!;
  await person.page.mouse.click(area.x + x * area.width, area.y + y * area.height);
}
async function pin(person: Person, x: number, y: number, text: string): Promise<void> {
  const before = await items(person).count();
  await clickPicture(person, x, y);
  await composer(person).pressSequentially(text);
  await person.press('Enter');
  await expect(items(person)).toHaveCount(before + 1);
}
/** Where a pin points at, as a share of the picture. */
async function placeOf(person: Person, one: Locator): Promise<number[]> {
  const [mark, area] = [(await one.boundingBox())!, (await picture(person).boundingBox())!];
  const share = [(mark.x - area.x) / area.width, (mark.y + mark.height - area.y) / area.height];
  return share.map((value) => Number(value.toFixed(2)));
}
async function reply(person: Person, text: string): Promise<void> {
  const field = thread(person).getByRole('textbox', { name: 'Reply' });
  await field.fill(text);
  await field.press('Enter');
  await expect(field).toHaveValue('');
}
type Version = { id: string; number: number; hash: string; createdAt: string };
async function stateOf({ page }: Person, { id }: Folder) {
  const { request } = page.context();
  const [file] = (await (await request.get(`/api/projects/${id}/psds`)).json()).psds;
  const versions = (await (await request.get(`/api/psds/${file.id}/versions`)).json()) as Version[];
  const { hash, version, createdAt } = file as Version & { version: number };
  return {
    id: file.id as string,
    file: { hash, version, createdAt },
    versions: versions.map(({ id: versionId, number, hash: content, createdAt: at }) => ({
      ...{ id: versionId, number, content, at },
    })),
  };
}
const shade = (name: string, blue: number) =>
  psd(name, [box('Only', 0, 0, 400, 300, [40, 90, blue, 255]), box('Mark', 90, 90, 40, 40, BLUE)]);
async function uploaded(person: Person, folder: Folder, name = 'a.psd'): Promise<void> {
  await openFolder(person, folder);
  await upload(person, [shade(name, 230)]);
  await expectReady(person, name);
  await button(person, 'Close uploads').click();
}

test('a lead points at something in a version, and the artist answers, resolves and saves again', async ({
  lead,
  artist,
  folder,
}) => {
  test.setTimeout(60_000);
  await uploaded(artist, folder);
  const before = await stateOf(artist, folder);

  await button(lead, 'Reviews').click();
  const saved = lead.page.getByRole('link', { name: /a\.psd/ }).filter({ hasText: folder.name });
  await expect(saved).toContainText('Version 1');
  await saved.click();
  await expect(items(lead)).toHaveCount(0);
  await pin(lead, 0.25, 0.5, 'Sáng hơn một chút nhé');
  await expect(pins(lead)).toHaveCount(1);
  expect(await placeOf(lead, pins(lead))).toEqual([0.25, 0.5]);

  await expect(chip(artist)).toHaveText('1 unresolved');
  await artist.page.getByRole('button', { name: /^Notifications, \d+ unread$/ }).click();
  await artist.page
    .getByRole('menuitem', { name: /commented on version 1 of a\.psd/ })
    .first()
    .click();
  await expect(messages(artist)).toContainText('Sáng hơn một chút nhé');
  await button(artist, 'Zoom in').click();
  await button(artist, 'Zoom in').click();
  expect(await placeOf(artist, pins(artist))).toEqual([0.25, 0.5]);

  await items(lead).click();
  await reply(artist, 'Dạ, em sửa ngay');
  await expect(messages(lead)).toHaveCount(2);
  await expect(messages(lead).last()).toContainText('Dạ, em sửa ngay');
  await button(artist, 'Resolve').click();
  // The one who is reading it is not interrupted.
  await expect(button(lead, 'Reopen')).toBeVisible();
  await expect(messages(lead)).toHaveCount(2);
  await expect(pins(lead)).toHaveClass(/is-resolved/);
  await button(lead, 'Back to all comments').click();
  await expect(items(lead)).toContainText('Resolved');
  expect(await stateOf(artist, folder)).toEqual(before);

  await openFolder(artist, folder);
  await expect(chip(artist)).toHaveCount(0);
  await upload(artist, [shade('a.psd', 250)]);
  await button(artist, 'Replace').click();
  await expect(versionRows(lead)).toHaveCount(2, { timeout: 20_000 });
  await expect(versionRows(lead).first()).toContainText('Newest');
  await expect(versionRows(lead).last()).toHaveAttribute('aria-pressed', 'true');
  await expect(versionRows(lead).last()).toContainText('1 resolved');
  await versionRows(lead).first().click();
  await expect(items(lead)).toHaveCount(0);
  await expect(pins(lead)).toHaveCount(0);
  await lead.page.getByRole('tab', { name: 'All versions' }).click();
  await expect(items(lead)).toContainText('Version 1');
  await items(lead).click();
  await expect(versionRows(lead).last()).toHaveAttribute('aria-pressed', 'true');
  await expect(messages(lead)).toHaveCount(2);
});

test('people who only answer can read and resolve everything but start nothing', async ({
  lead,
  artist,
  folder,
}) => {
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  const path = `/psd/${id}/versions/${versions[0]!.id}`;
  await goTo(lead, path);
  await button(lead, 'Add a general comment').click();
  await composer(lead).fill('Đẹp lắm');
  await lead.press('Enter');
  await expect(items(lead)).toContainText('General comment');

  await openFolder(artist, folder);
  await card(artist, 'a.psd').dblclick();
  await expect(artist.page.getByRole('region', { name: 'Comments' })).toContainText('1 unresolved');
  await artist.page.getByRole('button', { name: /^Show comments/ }).click();
  await expect(items(artist)).toContainText('Đẹp lắm');
  await expect(items(artist)).toContainText('Version 1');
  await expect(button(artist, 'Add a general comment')).toHaveCount(0);
  await clickPicture(artist, 0.5, 0.5);
  await expect(artist.page.locator('.toast')).toContainText('not start new ones');
  await expect(composer(artist)).toHaveCount(0);
  artist.expectedProblems.push(/status of 403/);
  const refused = await artist.page.context().request.post(`/api/psds/${id}/versions/${versions[0]!.id}/comments`, {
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
  await items(lead).click();
  await thread(lead).getByRole('button', { name: 'More' }).click();
  await lead.page.getByRole('menuitem', { name: 'Delete thread…' }).click();
  await button(lead, 'Delete').click();
  await expect(items(lead)).toHaveCount(0);
  await expect(artist.page.getByText('This comment is not there any more.')).toBeVisible();
});

test('what is resolved is faded, comes last and never covers what is left to do', async ({
  lead,
  artist,
  folder,
  browserName,
}) => {
  // Safari only goes to buttons with this key, unless the person changes a setting of the system.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  await goTo(lead, `/psd/${id}/versions/${versions[0]!.id}`);
  await pin(lead, 0.5, 0.5, 'First');
  await pin(lead, 0.8, 0.3, 'Second');
  // Both would cover the first one if they were not resolved.
  await clickPicture(lead, 0.5, 0.53);
  await composer(lead).fill('Third');
  await lead.press('Enter');
  await expect(items(lead)).toHaveText([/Third/, /Second/, /First/]);

  await goTo(artist, `/psd/${id}/versions/${versions[0]!.id}`);
  await expect(pins(artist)).toHaveCount(3);
  await items(lead).filter({ hasText: 'Third' }).click();
  await button(lead, 'Resolve').click();
  await expect(lead.page.locator('.toast')).toContainText('Thread resolved');
  for (const person of [lead, artist]) {
    await expect(items(person)).toHaveText([/Second/, /First/, /Third/]);
    await expect(items(person).last()).toContainText('Resolved');
    await expect(pins(person)).toHaveCount(3);
    const faded = pins(person).and(person.page.locator('.is-resolved'));
    await expect(faded).toHaveCount(1);
    await person.page.mouse.move(5, 5);
    await expect(faded.locator('.avatar')).toHaveCSS('opacity', '0.4');
    // Where both are, the open one gets the click.
    const [open, done] = [(await pins(person).first().boundingBox())!, (await faded.boundingBox())!];
    const y = (Math.max(open.y, done.y) + Math.min(open.y, done.y) + open.height) / 2;
    await person.page.mouse.click(open.x + open.width / 2, y);
    await expect(messages(person)).toContainText('First');
    await button(person, 'Back to all comments').click();
    await faded.focus();
    await person.press(`Shift+${tab}`);
    await person.press(tab);
    await expect(faded.locator('.avatar')).toHaveCSS('opacity', '1');
  }
  await expect(versionRows(lead)).toContainText('2 unresolved');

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
  await button(artist, 'Reopen').click();
  await expect(items(lead)).toHaveText([/Third/, /Second/, /First/]);
  await expect(lead.page.locator('.pin.is-resolved')).toHaveCount(0);
});

test('reviews mark what is new since the last visit and can show only what is open', async ({
  lead,
  artist,
  folder,
}) => {
  await uploaded(artist, folder, 'old.psd');
  const rows = lead.page.getByRole('link').filter({ hasText: folder.name });
  await button(lead, 'Reviews').click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('old.psd');
  await button(lead, 'Recents').click();
  await uploaded(artist, folder, 'new.psd');
  await button(lead, 'Reviews').click();
  await expect(rows).toHaveText([/new\.psd\s*New/, /old\.psd/]);
  await expect(rows.last()).not.toContainText('New');
  await rows.last().click();
  await pin(lead, 0.4, 0.4, 'Look here');
  await lead.page.getByRole('link', { name: 'All reviews' }).click();
  await expect(rows.last()).toContainText('1 unresolved');
  await expect(rows.first()).not.toContainText('New');
  await lead.page.getByRole('tab', { name: 'With unresolved comments' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('old.psd');

  await expect(button(artist, 'Reviews')).toHaveCount(0);
  await goTo(artist, '/psd/reviews');
  await expect(artist.page).toHaveURL(/\/psd$/);
});
