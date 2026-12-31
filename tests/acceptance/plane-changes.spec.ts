import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from '@playwright/test';
import {
  fakePlane,
  PLANE_KEY,
  planePerson,
  type PlaneTask,
} from '../../apps/server/src/tests/fake-plane.js';
import { makeText, type MadeLayer } from '../../packages/engine/io/psd/src/samples.js';
import { expect, test, type Person } from './app.js';
import {
  BLUE,
  box,
  card,
  CLEAR,
  downloaded,
  goTo,
  GREEN,
  layersAreDrawn,
  openFolder,
  openInViewer,
  pngAt,
  psd,
  RED,
  unzip,
  type Folder,
} from './psd.js';
import { PASSWORD, Share } from './share.js';

const offsetOf = (project: string) => ['chromium', 'firefox', 'webkit'].indexOf(project);
const PEOPLE = ['Binh', 'Anna', 'Dung'];
const PURPLE = [150, 60, 210, 255] as const;
const GOLD = [240, 180, 40, 255] as const;
const ground = box('Background', 0, 0, 640, 400, [238, 240, 246, 255], { id: 1 });
const round =
  (color: readonly [number, number, number, number], size: number) => (x: number, y: number) =>
    Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) < size / 2 ? color : CLEAR;

/** A shop, from back to front. */
const shop = ({
  button = BLUE,
  title = 'Shop',
  gem = 380,
  isNew = false,
}: {
  button?: MadeLayer['paint'];
  title?: string;
  gem?: number;
  isNew?: boolean;
}): MadeLayer[] => [
  ground,
  {
    ...{ id: 2, name: 'Popup' },
    children: [
      box('Panel', 120, 40, 400, 320, [255, 255, 255, 255], { id: 3 }),
      box('Gem', gem, 120, 80, 80, round(PURPLE, 80), { id: 4 }),
      ...(isNew
        ? [box('Star', 180, 130, 60, 60, round(GOLD, 60), { id: 8 })]
        : [box('Old badge', 180, 130, 60, 40, RED, { id: 5 })]),
      box('Nút Mua', 220, 280, 200, 48, button, { id: 6 }),
    ],
  },
  // Other words have other pixels.
  makeText(
    7,
    title,
    { x: 270, y: 90, font: 'Inter', size: 24 },
    {
      paint: title === 'Shop' ? PURPLE : BLUE,
    },
  ),
];

/** Five folders with eight pictures each, all of them drawn anew in the next version. */
const bazaar = (isNext: boolean): MadeLayer[] => [
  box('Background', 0, 0, 640, 400, [44, 40, 66, 255], { id: 1 }),
  ...Array.from({ length: 20 }, (_, index) =>
    box(`Lamp ${index}`, index * 32, 390, 8, 8, round(GOLD, 8), { id: 100 + index }),
  ),
  ...['Header', 'Rewards', 'Goods', 'Tabs', 'Footer'].map((name, row) => ({
    ...{ id: 10 + row * 10, name },
    children: [
      'ic_arrow',
      'ic_lock',
      'btn_buy',
      'bg_card',
      'ic_coin',
      'ic_bag',
      'frame',
      'tag',
    ].map((layer, column) => {
      const color = [60 + row * 45, 70 + column * 22, isNext ? 230 : 90, 255] as const;
      const paint = [arrow(color, isNext), round(color, 64), color][column % 3]!;
      const place = [12 + column * 78, 6 + row * 76, 64, 64] as const;
      return box(`${layer}_${row + 1}`, ...place, paint, { id: 11 + row * 10 + column });
    }),
  })),
];
/** Points to the right, and to the left in the next version. */
const arrow =
  (color: readonly [number, number, number, number], isLeft: boolean) => (x: number, y: number) =>
    Math.abs(y - 31.5) <= (isLeft ? x : 63 - x) / 2 + 0.5 ? color : CLEAR;

const section = ({ page }: Person) => page.getByRole('region', { name: 'Plane task' });
const panel = ({ page }: Person) => page.getByTestId('right-panel');
const dialog = ({ page }: Person) =>
  page.getByRole('dialog', { name: 'Tell the developer what changed' });
/** The tick box of a change, or of a whole folder. */
const tick = (person: Person, name: string) =>
  dialog(person).getByRole('checkbox', { name, exact: false });
const sendButton = (person: Person) =>
  dialog(person).getByRole('button', { name: 'Send to Plane' });
/** The one at the top of the page, not the one next to the task. */
const changeButton = ({ page }: Person) =>
  page.locator('.rp__top').getByRole('button', { name: 'Change', exact: true });
const lines = (person: Person) =>
  panel(person).getByRole('list', { name: 'Changes' }).getByRole('listitem');
const marks = ({ page }: Person) =>
  page.getByRole('group', { name: 'Marked changes' }).locator('rect');

/** Pictures of the steps, when somebody asks for them. */
async function shoot({ page }: Person, name: string): Promise<void> {
  const folder = process.env.CHANGE_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10_000 });
  await page.screenshot({ path: join(folder, `${name}.png`) });
}

test.describe('telling the developer what changed', () => {
  let plane: Awaited<ReturnType<typeof fakePlane>>;
  let share: Share;
  let team: string;

  type Visit = (options: { path: string }) => Promise<Person>;
  const logIn = async (person: Person, name: string) => {
    await person.page.getByLabel('Email').fill(`${name.toLowerCase()}@example.com`);
    await person.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await person.page.getByRole('button', { name: 'Log in' }).click();
  };
  const signedIn = async (visit: Visit, name: string) => {
    const person = await visit({ path: `${team}/login` });
    await logIn(person, name);
    await expect(person.page).toHaveURL(`${team}/files`);
    return person;
  };
  const made = async (person: Person, path: string, data: object) => {
    const answer = await person.page
      .context()
      .request.post(`${team}/api${path}`, { data, headers: { origin: team } });
    expect(answer.ok()).toBe(true);
    return answer.json();
  };
  /** What saving in Photoshop does. */
  const save = async (person: Person, id: string, layers: MadeLayer[]) => {
    const { request } = person.page.context();
    const { hash: base } = await (await request.get(`${team}/api/psds/${id}`)).json();
    const stored = await request.post(`${team}/api/blobs`, {
      headers: { 'content-type': 'application/octet-stream', origin: team },
      data: psd('Shop.psd', layers, 640, 400).buffer,
    });
    const { hash } = await stored.json();
    await made(person, `/psds/${id}/versions`, { hash, base, older: [] });
  };
  const linkTo = async (person: Person, key: string) => {
    await section(person).getByRole('button', { name: 'Link to a Plane task' }).click();
    const task = person.page.getByRole('button', { name: new RegExp(`^${key} `) });
    await task.click();
    await expect(section(person).getByRole('link', { name: new RegExp(`^${key} `) })).toBeVisible();
  };
  const setUp = async (browser: Browser, code: string) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const headers = { origin: team };
    const ids: Record<string, string> = {};
    for (const name of PEOPLE) {
      const email = `${name.toLowerCase()}@example.com`;
      const data = { name, email, password: PASSWORD, code };
      const answer = await context.request.post(`${team}/api/auth/signup`, { data, headers });
      expect(answer.ok()).toBe(true);
      ids[name] = (await answer.json()).user.id;
    }
    // The first person is the admin.
    const data = { email: 'binh@example.com', password: PASSWORD };
    await context.request.post(`${team}/api/auth/login`, { data, headers });
    for (const [name, role] of [
      ['Anna', 'art'],
      ['Dung', 'dev'],
    ] as const) {
      const path = `${team}/api/admin/users/${ids[name]}`;
      expect((await context.request.patch(path, { data: { role }, headers })).ok()).toBe(true);
    }
    const connected = await context.request.put(`${team}/api/plugins/plane`, {
      ...{ data: { address: plane.address, key: PLANE_KEY }, headers },
    });
    expect(connected.ok()).toBe(true);
    await context.close();
  };

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(150_000);
    const offset = offsetOf(testInfo.project.name);
    plane = await fakePlane();
    plane.members = PEOPLE;
    share = new Share(4511 + offset, 5611 + offset, { PLUGIN_KEY_SECRET: 'ab'.repeat(32) });
    const started = await share.start();
    team = started.team;
    await setUp(browser, started.code);
  });
  test.afterAll(async () => {
    share?.remove();
    await plane?.close();
  });

  test('from the start of the task to the replaced pictures, and once more', async ({ visit }) => {
    test.setTimeout(120_000);
    plane.start('Dung');
    plane.tasks[0]!.assignees = [planePerson('Dung')];
    const anna = await signedIn(visit, 'Anna');
    const folder = (await made(anna, '/projects', { name: 'Events' })) as Folder;
    const id = await openInViewer(anna, folder, psd('Shop.psd', shop({}), 640, 400));
    await linkTo(anna, 'EX-42');
    await linkTo(anna, 'EX-43');
    await expect(section(anna)).toContainText('In Plane: In Progress');
    await expect(section(anna)).toContainText('Taken by Dung · version 1 · just now');
    // Nobody has started with the other task.
    await expect(section(anna)).toContainText('In Plane: Todo');
    await expect(changeButton(anna)).toHaveCount(0);
    await shoot(anna, '1-taken');

    await save(anna, id, shop({ button: GREEN, title: 'Big shop', gem: 400, isNew: true }));
    await expect(changeButton(anna)).toBeVisible({ timeout: 20_000 });
    await expect(section(anna)).toContainText('Taken by Dung · version 1');
    await layersAreDrawn(anna);
    await shoot(anna, '2-change-button');

    await changeButton(anna).click();
    await expect(dialog(anna)).toContainText(
      'The comment goes to EX-42 Design the shop screen. Dung will be told.',
    );
    await expect(dialog(anna)).toContainText('Version 1 → 2 · 0 of 5 chosen');
    const textsIn = (folder: string) =>
      dialog(anna)
        .getByRole('group', { name: folder })
        .getByRole('listitem')
        .locator('.change-kind, .change-text');
    await expect(textsIn('Not in a folder')).toHaveText(['Text', 'Big shop“Shop” → “Big shop”']);
    await expect(textsIn('Popup')).toHaveText([
      ...['Picture', 'Nút Mua', 'Added', 'Star60 × 60 at x 180, y 130'],
      ...['Removed', 'Old badge', 'Moved', 'Gemx 380, y 120 → x 400, y 120'],
    ]);
    const note = dialog(anna).getByLabel('What should the developer know?');
    await expect(note).toBeFocused();
    await expect(sendButton(anna)).toBeDisabled();
    await tick(anna, 'Popup').click();
    await expect(dialog(anna)).toContainText('4 of 5 chosen');
    await tick(anna, 'Star').click();
    await tick(anna, 'Gem').click();
    await tick(anna, 'Big shop').click();
    await expect(dialog(anna)).toContainText('3 of 5 chosen');
    expect(
      await tick(anna, 'Popup').evaluate((each) => (each as HTMLInputElement).indeterminate),
    ).toBe(true);
    await note.fill('The button is green now');
    await shoot(anna, '3-dialog');
    await note.press('Enter');
    await expect(dialog(anna)).toHaveCount(0);
    await expect(changeButton(anna)).toHaveCount(0);
    const [comment] = plane.comments;
    expect(plane.comments).toHaveLength(1);
    expect(comment).toMatchObject({
      ...{ author: 'Anna', fromVersion: 1, toVersion: 2, note: 'The button is green now' },
      ...{ mentioned: [{ name: 'Dung' }], more: 0 },
    });
    expect(comment!.changes.map(({ layer }) => layer)).toEqual([
      ...['Big shop', 'Popup / Nút Mua', 'Popup / Old badge'],
    ]);
    await expect(
      section(anna).getByRole('link', { name: 'Sent to Plane · just now' }),
    ).toHaveAttribute(
      'href',
      `https://plane.example.com/example/browse/EX-42/#comment-${comment!.id}`,
    );

    // The developer comes from Plane and has to sign in first.
    const dung = await visit({ path: comment!.url });
    await logIn(dung, 'Dung');
    await expect(dung.page).toHaveURL(/\/psd\/[\w-]+\?changes=\w+&from=1$/);
    await layersAreDrawn(dung);
    await expect(panel(dung)).toContainText('Version 1 → 2');
    await expect(lines(dung)).toHaveCount(3);
    // All but the removed layer, which only has a box while it is chosen.
    await expect(marks(dung)).toHaveCount(2);
    await expect(changeButton(dung)).toHaveCount(0);

    const pictures = panel(dung).locator('.changes__pictures img');
    const areLoaded = () =>
      pictures.evaluateAll((all) =>
        all.map((each) => (each as HTMLImageElement).naturalWidth > 0 && each.getAttribute('alt')),
      );
    await lines(dung).nth(2).getByRole('button').click();
    await expect(marks(dung)).toHaveCount(3);
    await expect.poll(areLoaded).toEqual(['Before']);
    await lines(dung).nth(1).getByRole('button').click();
    await expect.poll(areLoaded).toEqual(['Before', 'After']);
    await expect.poll(() => dung.selected()).toEqual(['Nút Mua']);
    await shoot(dung, '4-marked-changes');

    const { name, bytes } = await downloaded(dung, () =>
      panel(dung).getByRole('button', { name: 'Download changed pictures' }).click(),
    );
    expect(name).toBe('Shop v2 changes.zip');
    const files = unzip(bytes);
    expect([...files.keys()].sort()).toEqual(['Big shop.png', 'Popup/Nút Mua.png']);
    expect(pngAt(files.get('Popup/Nút Mua.png')!).at(100, 20)).toEqual([...GREEN]);

    await expect(panel(dung)).toContainText('2 other changes were not sent');
    await panel(dung).getByRole('button', { name: 'Show all' }).click();
    await expect(lines(dung)).toHaveCount(5);
    await expect(marks(dung)).toHaveCount(4);
    await panel(dung).getByRole('button', { name: 'Hide', exact: true }).click();

    await panel(dung).getByRole('button', { name: 'Replaced' }).click();
    await expect(panel(dung).getByRole('status')).toHaveText(
      'Replaced by Dung · version 2 · just now',
    );
    // What was just done stays on the page.
    await expect(lines(dung)).toHaveCount(3);
    await expect(section(anna)).toContainText('Replaced by Dung · version 2 · just now');
    await expect(section(anna).getByRole('button', { name: 'See changes' })).toHaveCount(0);
    await shoot(dung, '5-replaced');

    // Anna is somewhere else when the next version is saved.
    await openFolder(anna, folder);
    await save(anna, id, shop({ button: RED, title: 'Big shop', gem: 400, isNew: true }));
    const chip = card(anna, 'Shop.psd').getByRole('button', { name: 'Change', exact: true });
    await expect(chip).toBeVisible({ timeout: 20_000 });
    await chip.click();
    await expect(dialog(anna)).toContainText('Version 2 → 3 · 0 of 1 chosen');
    await expect(anna.page).toHaveURL(`${team}/psd/${id}`);
    await tick(anna, 'Nút Mua').click();
    await sendButton(anna).click();
    await expect(dialog(anna)).toHaveCount(0);
    await expect(changeButton(anna)).toHaveCount(0);
    expect(plane.comments.map(({ fromVersion, toVersion }) => [fromVersion, toVersion])).toEqual([
      [1, 2],
      [2, 3],
    ]);

    // The first link is about everything since version 2 now, which the developer has.
    await goTo(dung, comment!.url);
    await expect(lines(dung)).toHaveCount(1);
    await panel(dung).getByRole('button', { name: 'Close changes' }).click();
    await expect(dung.page).toHaveURL(`${team}/psd/${id}`);
    await expect(section(dung)).toContainText('Sent to Plane');
    await expect(section(dung).getByRole('button', { name: 'Change', exact: true })).toHaveCount(0);
    await section(dung).getByRole('button', { name: 'See changes' }).click();
    await expect(lines(dung)).toHaveCount(1);
    for (const person of [anna, dung]) await person.page.goto('about:blank');
  });

  test('a plain save can only be sent with a note, and Plane being down is told', async ({
    visit,
  }) => {
    const anna = await signedIn(visit, 'Anna');
    const folder = (await made(anna, '/projects', { name: 'Gifts' })) as Folder;
    plane.start('Dung');
    plane.comments.length = 0;
    const id = await openInViewer(anna, folder, psd('Gift.psd', shop({}), 640, 400));
    await linkTo(anna, 'EX-42');
    await expect(section(anna)).toContainText('Taken by Dung');
    // The same layers in a file with other bytes.
    await save(anna, id, [...shop({}).slice(0, -1), { ...shop({}).at(-1)!, nameSource: 'lyr ' }]);
    await section(anna).getByRole('button', { name: 'Change', exact: true }).click();
    await expect(dialog(anna)).toContainText('No visible changes.');
    const send = sendButton(anna);
    await expect(send).toBeDisabled();
    await dialog(anna).getByLabel('What should the developer know?').fill('Only saved again');

    plane.answer = { status: 502, body: '' };
    anna.expectedProblems.push(/status of 502 .*\/api\/plane-links\//);
    await send.click();
    await expect(dialog(anna).getByRole('alert')).toContainText('Plane did not answer.');
    plane.answer = undefined;
    await send.click();
    await expect(dialog(anna)).toHaveCount(0);
    expect(plane.comments).toMatchObject([{ note: 'Only saved again', changes: [] }]);
    await anna.page.goto('about:blank');
  });

  test('hundreds of changes stay easy to send and to go through', async ({ visit }) => {
    const anna = await signedIn(visit, 'Anna');
    const folder = (await made(anna, '/projects', { name: 'Maps' })) as Folder;
    plane.start('Dung');
    plane.tasks[0]!.assignees = [planePerson('Dung')];
    plane.comments.length = 0;
    const tiles = (red: number): MadeLayer[] =>
      Array.from({ length: 300 }, (_, index) =>
        box(`Tile ${index}`, (index % 25) * 25, Math.floor(index / 25) * 32, 20, 24, [
          ...([red, index % 256, 90, 255] as const),
        ]),
      );
    const id = await openInViewer(anna, folder, psd('Map.psd', tiles(40), 640, 400));
    await linkTo(anna, 'EX-42');
    await expect(section(anna)).toContainText('Taken by Dung');
    await save(anna, id, tiles(200));
    await changeButton(anna).click({ timeout: 20_000 });
    await expect(dialog(anna)).toContainText('Version 1 → 2 · 0 of 301 chosen');
    await expect(dialog(anna).getByRole('listitem').first()).toHaveText(
      'FileMost of the file is new300 of 300 layers',
    );
    await dialog(anna).getByRole('button', { name: 'Select all' }).click();
    await expect(dialog(anna)).toContainText('301 of 301 chosen');
    await expect(dialog(anna)).toContainText('The comment names the first 50 and links to all.');
    const send = sendButton(anna);
    await expect(send).toBeInViewport({ ratio: 1 });
    await shoot(anna, 'many-dialog');
    await send.click();
    await expect(dialog(anna)).toHaveCount(0);
    expect(plane.comments[0]).toMatchObject({ more: 251, changes: { length: 50 } });

    await goTo(anna, plane.comments[0]!.url);
    await layersAreDrawn(anna);
    await expect(lines(anna)).toHaveCount(301);
    await expect(marks(anna)).toHaveCount(300);
    await lines(anna).last().getByRole('button').click();
    await expect.poll(() => anna.selected()).toEqual(['Tile 0']);
    await shoot(anna, 'many-marked');
    await anna.page.goto('about:blank');
  });

  test('a few of many changes go to whoever goes on from a design task', async ({ visit }) => {
    const [design, build] = plane.tasks as [PlaneTask, PlaneTask];
    Object.assign(design, { state: 'Done', stateGroup: 'completed', blocks: [build.key] });
    Object.assign(design, { startedBy: planePerson('Anna'), assignees: [planePerson('Anna')] });
    build.name = 'Build the shop screen';
    build.assignees = [planePerson('Dung')];
    plane.start('Dung', new Date(), build.key);
    plane.comments.length = 0;
    const anna = await signedIn(visit, 'Anna');
    await anna.page.setViewportSize({ width: 1440, height: 900 });
    const folder = (await made(anna, '/projects', { name: 'Shops' })) as Folder;
    const id = await openInViewer(anna, folder, psd('Bazaar.psd', bazaar(false), 640, 400));
    await linkTo(anna, design.key);
    await expect(section(anna)).toContainText(`${build.key} in Plane: In Progress`);
    await save(anna, id, bazaar(true));
    await changeButton(anna).click({ timeout: 20_000 });
    await expect(dialog(anna)).toContainText(
      `The comment goes to ${build.key} Build the shop screen. Dung will be told.`,
    );
    await expect(dialog(anna)).toContainText('0 of 40 chosen');
    await expect(dialog(anna).getByRole('group')).toHaveCount(5);
    const arePicturesLoaded = () =>
      dialog(anna)
        .getByRole('group')
        .first()
        .locator('img')
        .evaluateAll((all) => all.every((each) => (each as HTMLImageElement).naturalWidth > 0));
    await expect.poll(arePicturesLoaded).toBe(true);
    await shoot(anna, 'many-folders-nothing-chosen');

    // Without a mouse.
    await tick(anna, 'ic_arrow_5').focus();
    await anna.press('Space');
    await anna.press('Enter');
    await expect(dialog(anna)).toContainText('1 of 40 chosen');
    await tick(anna, 'Rewards').click();
    await dialog(anna).getByLabel('What should the developer know?').fill('The arrow is new');
    await expect(dialog(anna)).toContainText('9 of 40 chosen');
    await shoot(anna, 'many-folders-some-chosen');
    await anna.page.setViewportSize({ width: 1100, height: 700 });
    await tick(anna, 'Rewards').scrollIntoViewIfNeeded();
    for (const part of [sendButton(anna), dialog(anna).getByRole('button', { name: 'Clear' })])
      await expect(part).toBeInViewport({ ratio: 1 });
    await shoot(anna, 'many-folders-small-window');
    await sendButton(anna).click();
    await expect(dialog(anna)).toHaveCount(0);
    await expect(changeButton(anna)).toHaveCount(0);
    expect(plane.comments).toMatchObject([
      { taskId: build.id, more: 0, changes: { length: 9 }, note: 'The arrow is new' },
    ]);

    const dung = await visit({ path: plane.comments[0]!.url });
    await dung.page.setViewportSize({ width: 1440, height: 900 });
    await logIn(dung, 'Dung');
    await layersAreDrawn(dung);
    await expect(panel(dung).getByRole('heading')).toHaveText(`Changes for ${build.key}`);
    await expect(lines(dung)).toHaveCount(9);
    await expect(marks(dung)).toHaveCount(9);
    await lines(dung).first().getByRole('button').click();
    await expect
      .poll(() =>
        panel(dung)
          .locator('.changes__pictures img')
          .evaluateAll((all) => all.map((each) => (each as HTMLImageElement).naturalWidth)),
      )
      .toEqual([64, 64]);
    await shoot(dung, 'panel-only-sent');
    await panel(dung).getByRole('button', { name: 'Show all' }).click();
    await expect(lines(dung)).toHaveCount(40);
    await shoot(dung, 'panel-all');
    await dung.page.setViewportSize({ width: 1100, height: 700 });
    await panel(dung).getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(lines(dung)).toHaveCount(9);
    await shoot(dung, 'panel-small-window');

    // Once the PSD is linked to that task as well, the comment still leads to what can be done.
    await goTo(anna, `${team}/psd/${id}`);
    await linkTo(anna, build.key);
    await expect(section(anna)).toContainText('In Plane: In Progress');
    await expect(section(anna)).not.toContainText(`${build.key} in Plane`);
    await save(anna, id, bazaar(false));
    await expect(changeButton(anna)).toBeVisible({ timeout: 20_000 });
    await goTo(dung, plane.comments[0]!.url);
    await expect(panel(dung).getByRole('heading')).toHaveText(`Changes for ${build.key}`);
    await panel(dung).getByRole('button', { name: 'Replaced' }).click();
    await expect(section(anna)).toContainText('Replaced by Dung · version 3');
    for (const person of [anna, dung]) await person.page.goto('about:blank');
  });
});
