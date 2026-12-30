import { randomBytes } from 'node:crypto';
import type { Person } from './app.js';
import { pasted } from './clipboard.js';
import {
  BLUE,
  box,
  card,
  expect,
  expectReady,
  layersAreDrawn,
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

const button = ({ page }: Person, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const versions = ({ page }: Person) =>
  page.getByRole('dialog', { name: /^Versions of/ }).getByRole('list', { name: 'Versions' });
const version = (person: Person, number: number) =>
  versions(person).getByRole('button', { name: `Version ${number}` });
const question = ({ page }: Person) => page.getByRole('dialog', { name: /^Pick version/ });
/** Not the same as in an earlier run, because space is only freed when nothing else has it. */
const color = [...randomBytes(2)] as [number, number];
const shade = (blue: number) =>
  psd('a.psd', [
    box('Only', 0, 0, 400, 300, [...color, blue, 255]),
    box('Mark', 9, 9, 40, 40, BLUE),
  ]);

async function save(person: Person, blue: number): Promise<void> {
  await upload(person, [shade(blue)]);
  await button(person, 'Replace').click();
  await expect(person.page.getByRole('region', { name: 'Uploads' })).toContainText(
    '1 file uploaded',
  );
  await button(person, 'Close uploads').click();
}
/** A file with this many versions. */
async function saved(person: Person, folder: Folder, count: number): Promise<void> {
  await openFolder(person, folder);
  await upload(person, [shade(100)]);
  await expectReady(person, 'a.psd');
  await button(person, 'Close uploads').click();
  for (let index = 1; index < count; index += 1) await save(person, 100 + 40 * index);
}
async function showVersions(person: Person): Promise<void> {
  await card(person, 'a.psd')
    .getByRole('button', { name: /More actions/ })
    .click();
  await person.page.getByRole('menuitem', { name: 'Versions', exact: true }).click();
  await expect(versions(person)).toBeVisible();
}
async function comment(person: Person, folder: Folder, number: number): Promise<void> {
  const { request } = person.page.context();
  const [file] = (await (await request.get(`/api/projects/${folder.id}/psds`)).json()).psds;
  const all = await (await request.get(`/api/psds/${file.id}/versions`)).json();
  const { id } = all.find((each: { number: number }) => each.number === number);
  const path = `/api/psds/${file.id}/versions/${id}/comments`;
  expect((await request.post(path, { data: { body: 'Too dark', mentions: [] } })).ok()).toBe(true);
}

test('a lead picks a version from the list of files that wait, and everybody sees what goes when', async ({
  lead,
  artist,
  folder,
}) => {
  test.setTimeout(60_000);
  await saved(artist, folder, 3);
  await comment(lead, folder, 1);

  await button(lead, 'Reviews').click();
  await lead.page.getByRole('tab', { name: 'Waiting for a pick' }).click();
  const waiting = lead.page
    .getByRole('list', { name: 'Files that wait for a pick' })
    .getByRole('button')
    .filter({ hasText: folder.name });
  await expect(waiting).toContainText('2 old versions');
  await waiting.click({ button: 'right' });
  await lead.page.getByRole('menuitem', { name: 'Copy name' }).click();
  await expect.poll(() => pasted(lead)).toBe('a.psd');
  await waiting.click();
  await version(lead, 3).click();
  await button(lead, 'Pick this version').click();
  await expect(question(lead)).toContainText('All other versions (2) will be deleted for good');
  await expect(question(lead)).toContainText(/Frees at least [\d.]+ KB/);
  await expect(question(lead)).toContainText('1 unresolved comment on them will be deleted too.');
  await expect(question(lead)).not.toContainText('Newer work');

  await showVersions(artist);
  await expect(versions(artist)).not.toContainText('Deleted');
  await question(lead).getByRole('button', { name: 'Pick and delete 2 versions' }).click();
  await expect(question(lead)).toHaveCount(0);
  for (const person of [lead, artist]) {
    await expect(version(person, 3)).toContainText('Picked');
    await expect(version(person, 3)).toContainText(/Picked by .+ · just now/);
    await expect(version(person, 3)).not.toContainText('Deleted');
    for (const number of [1, 2])
      await expect(version(person, number)).toContainText('Deleted in 3 days');
  }
  await expect(waiting).toHaveCount(0);

  // The artist sees it all, and can still get an old version back, but not pick one.
  await version(artist, 1).click();
  await expect(button(artist, 'Download version 1')).toBeEnabled();
  await expect(artist.page.getByRole('button', { name: /^(Pick|Undo pick)/ })).toHaveCount(0);
  await button(artist, 'Restore version 1').click();
  await expect(version(artist, 4)).toContainText('Newest');
  await expect(version(artist, 4)).not.toContainText('Deleted');
  await expect(version(lead, 3)).toContainText('Picked');

  await version(lead, 3).click();
  await button(lead, 'Undo pick').click();
  await expect(versions(artist)).not.toContainText(/Picked|Deleted/);
  await expect(versions(lead)).not.toContainText(/Picked|Deleted/);
});

test('an older version becomes the newest one, and work saved meanwhile is never deleted unseen', async ({
  lead,
  artist,
  folder,
}) => {
  test.setTimeout(60_000);
  await saved(artist, folder, 2);
  await openFolder(lead, folder);
  await showVersions(lead);
  await version(lead, 1).click();
  await button(lead, 'Pick this version').click();
  await expect(question(lead)).toContainText('It comes back as a new version');
  await expect(question(lead)).toContainText(/Newer work is among them: version 2 by .+\./);

  // The answer to the first question comes too late.
  let isLate = true;
  await lead.page.route(/\/versions\/[^/]+\/pick$/, async (route) => {
    if (route.request().method() === 'POST' && isLate) {
      isLate = false;
      await save(artist, 220);
    }
    return route.continue();
  });
  lead.expectedProblems.push(/409 \(Conflict\)/);
  await question(lead).getByRole('button', { name: 'Pick and delete 2 versions' }).click();
  await expect(question(lead)).toContainText('Somebody saved a newer version in the meantime.');
  await expect(question(lead)).toContainText(/version 3 by .+, version 2 by/);
  await expect(versions(lead)).not.toContainText(/Picked|Deleted/);

  await question(lead).getByRole('button', { name: 'Pick and delete 3 versions' }).click();
  await expect(version(lead, 4)).toContainText('Picked');
  await expect(version(lead, 4)).toContainText('Newest');
  await expect(version(lead, 4)).toContainText('Version 1 again');
  await expect(version(lead, 4)).toHaveAttribute('aria-pressed', 'true');
  await expect(versions(lead).getByText('Deleted in 3 days')).toHaveCount(3);
});

test('a version is picked while looking at its comments, and the page goes on with it', async ({
  lead,
  artist,
  folder,
}) => {
  await saved(artist, folder, 2);
  await openFolder(lead, folder);
  await card(lead, 'a.psd').dblclick();
  await layersAreDrawn(lead);
  const file = lead.page.url();
  await button(lead, 'Versions').click();
  await version(lead, 1).click();
  await button(lead, 'Comments on version 1').click();
  const rows = lead.page.getByRole('list', { name: 'Versions' }).getByRole('button');
  await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
  await button(lead, 'Pick this version').click();
  await question(lead).getByRole('button', { name: 'Pick and delete 2 versions' }).click();
  // What was picked is the file now, so there is nothing else to look at.
  await expect(lead.page).toHaveURL(file);
  await layersAreDrawn(lead);
  await expect(lead.page.getByRole('tab', { name: 'Comments' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await lead.page.getByRole('tab', { name: 'Export' }).click();
  await button(lead, 'Versions').click();
  await expect(version(lead, 3)).toContainText('Picked');
  await expect(version(lead, 3)).toContainText('Newest');
  await expect(versions(lead).getByText('Deleted in 3 days')).toHaveCount(2);
  await version(lead, 3).click();
  await button(lead, 'Undo pick').click();
  await expect(versions(lead)).not.toContainText('Deleted');
});
