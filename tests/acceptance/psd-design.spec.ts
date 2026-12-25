import type { Locator } from '@playwright/test';
import type { Person } from './app.js';
import {
  BLUE,
  box,
  card,
  clickAt,
  DOCUMENT,
  expect,
  expectReady,
  goTo,
  GREEN,
  layersAreDrawn,
  near,
  openFolder,
  openInViewer,
  place,
  psd,
  RED,
  smallPsd,
  test,
  upload,
  WHITE,
  type Folder,
  type UploadedFile,
} from './psd.js';

const libraryRow = ({ page }: Person, name: string, at = 0) =>
  page.getByTestId('library-layers').getByRole('treeitem', { name, exact: true }).nth(at);
const wholeFile = ({ page }: Person) => page.getByRole('button', { name: /^Whole file/ });
const importCard = ({ page }: Person) => page.getByRole('status', { name: 'Import', exact: true });
const showView = ({ page }: Person, name: 'File' | 'Assets') =>
  page.getByRole('navigation').getByRole('button', { name, exact: true }).click();

/** Uploads a file, starts an empty design file and finds the layers of the first one there. */
async function openInAssets(person: Person, folder: Folder, file: UploadedFile): Promise<void> {
  await openFolder(person, folder);
  await upload(person, [file]);
  await expectReady(person, file.name);
  await goTo(person, '/files');
  await person.createEmptyFile();
  await showView(person, 'Assets');
  const { page } = person;
  const panel = page.getByRole('region', { name: 'Assets' });
  // The panel remembers where it was, which is another folder.
  const back = panel.getByRole('button', { name: /^Back/ });
  while (await back.isVisible()) await back.click();
  await panel.getByRole('button', { name: folder.name, exact: true }).click();
  await panel.getByRole('button', { name: file.name, exact: true }).click();
  await expect(libraryRow(person, 'Popup')).toBeVisible();
}
const dropOn = (person: Person, source: Locator, x: number, y: number) =>
  source.dragTo(person.canvas, { targetPosition: { x, y } });

/** What the fields of the right panel say about the place of the selected layer. */
async function boxOf(person: Person): Promise<number[]> {
  const read = (label: string) => person.field(label).inputValue();
  const values = await Promise.all(['X position', 'Y position', 'Width', 'Height'].map(read));
  return values.map(Number);
}
const looksLike = (person: Person, point: [number, number], color: readonly number[]) =>
  expect.poll(async () => near(await person.colorAt(point), color)).toBe(true);

test('layers of the library are dragged onto the canvas without being uploaded', async ({
  first,
  second,
  folder,
}) => {
  await openInAssets(first, folder, psd('Popup màn hình.psd'));
  const url = first.page.url();
  const sent: string[] = [];
  first.page.on('request', (request) => {
    if (request.method() !== 'GET') sent.push(new URL(request.url()).pathname);
  });
  await second.open(url);

  await dropOn(first, libraryRow(first, 'Popup'), 500, 400);
  await looksLike(first, [500, 480], BLUE);
  await looksLike(second, [500, 480], BLUE);
  expect(sent.filter((path) => path.startsWith('/api/blobs'))).toEqual([]);
  expect(await boxOf(first)).toEqual([expect.any(Number), expect.any(Number), 200, 200]);
  // The panel is 200 wide with its middle at the pointer, and the ring is 140 from its left.
  await looksLike(first, [500 - 100 + 140 + 5, 400 - 100 + 10 + 20], RED);
  await showView(first, 'File');
  await first.canvas.focus();
  const outline = ['Popup', '-icon', '-Nút Đóng', '-Panel'];
  await first.layer('Popup').locator('.layer__twisty').click();
  expect(await first.outline()).toEqual(outline);

  await first.canvas.focus();
  await first.press('ControlOrMeta+z');
  await expect(first.layers).toHaveCount(0);
  await expect(second.layers).toHaveCount(0);
  await first.press('ControlOrMeta+Shift+z');
  await expect(second.layer('Popup')).toBeVisible();
});

test('several layers keep their places and go into the frame under the pointer', async ({
  first,
  folder,
}) => {
  await openInAssets(first, folder, psd('Two.psd'));
  await first.draw('f', [250, 150], [750, 650]);
  expect((await boxOf(first)).slice(2)).toEqual([500, 500]);
  // The small green one and the red one 40 below it, after picking the background by mistake.
  await libraryRow(first, 'Background').click();
  await libraryRow(first, 'icon').click();
  await libraryRow(first, 'a/b:c?').click({ modifiers: ['ControlOrMeta'] });
  await dropOn(first, libraryRow(first, 'icon'), 500, 400);
  await looksLike(first, [500, 380], GREEN);
  await looksLike(first, [500, 420], RED);
  await showView(first, 'File');
  await expect.poll(() => first.outline()).toEqual(['Frame', '-a/b:c?', '-icon']);

  await first.layer('icon').click();
  const [x, y] = await boxOf(first);
  await first.layer('a/b:c?').click();
  expect(await boxOf(first)).toEqual([x, y! + 40, 30, 20]);

  await first.canvas.focus();
  await first.press('ControlOrMeta+z');
  await expect.poll(() => first.outline()).toEqual(['Frame']);
});

test('a layer is found by name and goes to the middle of the view', async ({ first, folder }) => {
  await openInAssets(first, folder, psd('Search.psd'));
  const { page } = first;
  await page.getByRole('searchbox', { name: 'Search layers' }).fill('dong');
  await expect(page.getByTestId('library-layers').getByRole('treeitem')).toHaveCount(1);
  await expect(libraryRow(first, 'Nút Đóng')).toContainText('in Popup');
  await libraryRow(first, 'Nút Đóng').dblclick();
  const view = (await first.canvas.boundingBox())!;
  const [x, y] = [Math.round(view.width / 2), Math.round(view.height / 2)];
  // The ring is 38 wide and empty in the middle.
  await looksLike(first, [x - 15, y], RED);

  // Hidden and locked layers can be seen and moved once somebody picked them.
  await first.press('ControlOrMeta+a');
  await first.press('Delete');
  for (const name of ['Secret', 'Background']) {
    await page.getByRole('searchbox', { name: 'Search layers' }).fill(name);
    await libraryRow(first, name).dblclick();
    await looksLike(first, [x, y], name === 'Secret' ? RED : WHITE);
  }
  await showView(first, 'File');
  await expect(first.layers).toHaveCount(2);
  await expect(page.getByTestId('layers-panel').locator('.is-locked, .is-hidden')).toHaveCount(0);
});

test('a whole file becomes a frame of the same size', async ({ first, folder }) => {
  await openInAssets(first, folder, psd('Whole.psd'));
  const { page } = first;
  await dropOn(first, wholeFile(first), 500, 400);
  await looksLike(first, [310, 260], WHITE);
  await looksLike(first, [335, 280], GREEN);
  expect((await boxOf(first)).slice(2)).toEqual([400, 300]);
  await first.canvas.focus();
  await first.press('ControlOrMeta+z');
  await showView(first, 'File');
  await expect(first.layers).toHaveCount(0);

  // The same from the list of files.
  await showView(first, 'Assets');
  await page.getByRole('button', { name: 'Back to files' }).click();
  await dropOn(first, page.getByRole('button', { name: 'Whole.psd', exact: true }), 500, 400);
  await looksLike(first, [335, 280], GREEN);
  await showView(first, 'File');
  await expect(first.layer('Whole')).toBeVisible();
});

test('a file opens as a design file with the arrangement, and outlives the original', async ({
  first,
  second,
  folder,
}) => {
  const { page } = first;
  const id = await openInViewer(first, folder, psd('Màn hình chính.psd'));
  // Moves the green one from 20, 20 to 60, 20 and switches the red one below it off.
  await clickAt(first, 35, 30);
  for (let step = 0; step < 4; step += 1) await first.press('Shift+ArrowRight');
  await first.layer('a/b:c?').click();
  await first.layer('a/b:c?').hover();
  await first.layer('a/b:c?').getByRole('button', { name: /^Hide/ }).click();
  await page.getByRole('button', { name: 'Open as design file' }).click();

  // The arrangement is in the new file, so nobody has to be asked about it.
  await first.isReady();
  await expect(importCard(first)).toHaveCount(0);
  await expect(page.locator('.file-head__name')).toHaveText('Màn hình chính');
  await expect.poll(() => first.outline()).toEqual(['Màn hình chính']);
  await first.layer('Màn hình chính').click();
  expect(await boxOf(first)).toEqual([0, 0, 400, 300]);
  await first.layer('Màn hình chính').locator('.layer__twisty').click();
  expect(await first.outline()).toEqual([
    'Màn hình chính',
    '-Secret',
    '-a/b:c?',
    '-icon',
    '-Popup',
    '-Background',
  ]);
  await expect(first.layer('Secret')).toHaveClass(/is-hidden/);
  await expect(first.layer('a/b:c?')).toHaveClass(/is-hidden/);
  await expect(first.layer('Background')).toHaveClass(/is-locked/);
  await first.layer('icon').click();
  expect(await boxOf(first)).toEqual([60, 20, 30, 20]);

  // Everything of the original goes away, also for somebody who has never seen it.
  const { request } = page.context();
  expect((await request.delete(`/api/psds/${id}`)).ok()).toBe(true);
  await second.open(page.url());
  await second.canvas.focus();
  await second.press('Shift+1');
  const view = (await second.canvas.boundingBox())!;
  await looksLike(second, [Math.round(view.width / 2), Math.round(view.height / 2) + 20], BLUE);
});

test('layers that the editor cannot draw become one picture and are named', async ({
  first,
  folder,
}) => {
  const { page } = first;
  await openInViewer(
    first,
    folder,
    psd('Effects.psd', [
      box('Backdrop', 0, 0, 400, 300, WHITE),
      box('Frame of the avatar', 100, 50, 200, 200, BLUE),
      box('Avatar', 60, 100, 100, 100, RED, { clipping: true }),
      box('Shine', 200, 150, 150, 50, GREEN, { blendMode: 'multiply' }),
    ]),
  );
  await layersAreDrawn(first);
  const seen = new Map<string, number[]>();
  const points = {
    avatar: [120, 150],
    cut: [80, 150],
    shine: [250, 170],
    frame: [200, 80],
  } as const;
  for (const [name, [x, y]] of Object.entries(points))
    seen.set(name, await first.colorAt(await place(first, x, y)));
  await page.getByRole('button', { name: 'Effects.psd', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open as design file' }).click();
  await first.isReady();
  await expect(importCard(first)).toContainText('Some layers of Effects.psd are different here');
  await expect(importCard(first)).toContainText(
    'Shine uses a blend mode. One picture of 4 layers: Shine, Avatar, Frame of the avatar, Backdrop',
  );

  await first.canvas.focus();
  await first.press('ControlOrMeta+0');
  await first.press('Shift+1');
  const zoom =
    Number.parseInt((await page.getByRole('button', { name: 'Zoom' }).textContent())!, 10) / 100;
  const view = (await first.canvas.boundingBox())!;
  for (const [name, [x, y]] of Object.entries(points)) {
    const point: [number, number] = [
      Math.round(view.width / 2 + (x - 200) * zoom),
      Math.round(view.height / 2 + (y - 150) * zoom),
    ];
    await looksLike(first, point, seen.get(name)!);
  }
  await importCard(first).getByRole('button', { name: 'Close' }).click();
  await expect(importCard(first)).toHaveCount(0);
});

test('a file opens as a design file from the menu in its folder', async ({ first, folder }) => {
  await openFolder(first, folder);
  await upload(first, [smallPsd('Tiny.psd'), psd('Menu.psd', DOCUMENT)]);
  await expectReady(first, 'Tiny.psd', 'Menu.psd');
  await card(first, 'Menu.psd').click({ button: 'right' });
  await first.page.getByRole('menuitem', { name: 'Open as design file' }).click();
  await first.isReady();
  await expect.poll(() => first.outline()).toEqual(['Menu']);
});
