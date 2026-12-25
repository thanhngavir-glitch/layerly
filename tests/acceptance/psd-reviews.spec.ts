import {
  button,
  composer,
  items,
  messages,
  save,
  send,
  started,
  stateOf,
  tab,
  test,
  thread,
  uploaded,
} from './psd-comments.js';
import { clickAt, expect, goTo, layersAreDrawn } from './psd.js';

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
  await layersAreDrawn(lead);
  await lead.press('c');
  await clickAt(lead, 160, 120);
  await send(lead, 'Look here');
  await button(lead, 'old.psd').click();
  await lead.page.getByRole('menuitem', { name: 'All reviews' }).click();
  await expect(rows.last()).toContainText('1 unresolved');
  await expect(rows.first()).not.toContainText('New');
  await lead.page.getByRole('tab', { name: 'With unresolved comments' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('old.psd');

  await expect(button(artist, 'Reviews')).toHaveCount(0);
  await goTo(artist, '/psd/reviews');
  await expect(artist.page).toHaveURL(/\/psd$/);
});

test('an older version is looked at on its own page, which leads back to the file', async ({
  lead,
  artist,
  folder,
}) => {
  test.setTimeout(60_000);
  await uploaded(artist, folder);
  const { id, versions } = await stateOf(artist, folder);
  const [first] = versions;
  await started(lead, id, first!.id, 'Bản đầu', { x: 0.25, y: 0.5 });
  await save(artist, id);
  await goTo(lead, `/psd/${id}/versions/${first!.id}`);
  const picture = lead.page.getByTestId('review-picture').getByRole('img');
  await expect(picture).toBeVisible();
  const pins = lead.page.getByRole('group', { name: 'Comment pins' }).getByRole('button');
  await expect(pins).toHaveCount(1);
  await button(lead, 'Zoom in').click();
  await button(lead, 'Zoom in').click();
  const [mark, area] = [(await pins.boundingBox())!, (await picture.boundingBox())!];
  expect((mark.x - area.x) / area.width).toBeCloseTo(0.25, 2);
  expect((mark.y + mark.height - area.y) / area.height).toBeCloseTo(0.5, 2);

  await lead.page.mouse.click(area.x + 0.5 * area.width, area.y + 0.4 * area.height);
  await composer(lead).fill('Về bản cũ');
  await lead.press('Enter');
  await expect(messages(lead)).toContainText('Về bản cũ');
  await lead.press('Escape');
  await expect(thread(lead)).toHaveCount(0);
  const rows = lead.page.getByRole('list', { name: 'Versions' }).getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText('2 unresolved');
  await tab(lead, 'All versions').click();
  await expect(items(lead)).toHaveText([/Version 1.*Về bản cũ/s, /Version 1.*Bản đầu/s]);

  // The newest version is the file itself, where both are still to do.
  await rows.first().click();
  await expect(lead.page).toHaveURL(new RegExp(`/psd/${id}$`));
  await layersAreDrawn(lead);
  await expect(items(lead)).toHaveCount(2);
  await goTo(lead, `/psd/${id}/versions`);
  await expect(lead.page).toHaveURL(new RegExp(`/psd/${id}$`));
});
