import type { Person } from './app.js';
import {
  BLUE,
  box,
  card,
  clickAt,
  colorAt,
  downloaded,
  dragStartOf,
  expect,
  exportButton,
  goTo,
  GREEN,
  hasDragOut,
  layersAreDrawn,
  near,
  openInViewer,
  place,
  pngAt,
  psd,
  RED,
  sha256,
  test,
  WHITE,
} from './psd.js';

type Point = [x: number, y: number];

/** Drags on the canvas from one pixel of the document to another. */
async function dragOn(person: Person, from: Point, to: Point, keys: string[] = []): Promise<void> {
  for (const key of keys) await person.page.keyboard.down(key);
  await person.drag(await place(person, ...from), await place(person, ...to));
  for (const key of keys) await person.page.keyboard.up(key);
}
const shows = (person: Person, [x, y]: Point, color: readonly number[]) =>
  expect.poll(async () => near(await colorAt(person, x, y), color)).toBe(true);
const isAt = async (person: Person, x: number, y: number) => {
  await expect(person.field('X position')).toHaveValue(String(x));
  await expect(person.field('Y position')).toHaveValue(String(y));
};
const changed = ({ page }: Person) => page.getByText('Arrangement changed');
test('a layer is dragged on the canvas, for this visit only', async ({ first, second, folder }) => {
  const id = await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  await dragOn(first, [30, 30], [80, 230]);
  expect(await first.selected()).toEqual(['icon']);
  await isAt(first, 70, 220);
  await shows(first, [80, 230], GREEN);
  await shows(first, [30, 30], WHITE);
  await expect(changed(first)).toBeVisible();

  await first.press('ControlOrMeta+z');
  await shows(first, [30, 30], GREEN);
  await expect(changed(first)).toHaveCount(0);
  await first.press('ControlOrMeta+Shift+z');
  await shows(first, [80, 230], GREEN);

  await goTo(second, `/psd/${id}`);
  await layersAreDrawn(second);
  await shows(second, [30, 30], GREEN);
  await expect(changed(second)).toHaveCount(0);

  await page.getByRole('button', { name: 'Reset: Arrangement changed' }).click();
  await shows(first, [30, 30], GREEN);
  await expect(changed(first)).toHaveCount(0);
});

test('groups and several layers move together, by keys and numbers too', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, psd('poster.psd'));
  await first.layer('Popup').click();
  await isAt(first, 100, 50);
  await expect(first.field('Width')).toHaveValue('200');
  await expect(first.field('Height')).toBeDisabled();
  // Within the group, and not on the layer that is there.
  await dragOn(first, [200, 200], [260, 230]);
  expect(await first.selected()).toEqual(['Popup']);
  await isAt(first, 160, 80);
  await shows(first, [190, 120], GREEN);
  await shows(first, [350, 270], BLUE);
  await shows(first, [110, 60], WHITE);

  await first.press('ArrowLeft');
  await first.press('Shift+ArrowUp');
  await isAt(first, 159, 70);
  await first.press('ControlOrMeta+z');
  await isAt(first, 160, 80);
  await first.fill('X position', '100');
  await first.fill('Y position', '50');
  await expect(changed(first)).toHaveCount(0);

  await clickAt(first, 30, 30);
  await clickAt(first, 30, 70, ['Shift']);
  await expect.poll(() => first.selected()).toEqual(['a/b:c?', 'icon']);
  // Between the two, where only the background is.
  await dragOn(first, [30, 50], [70, 240], ['Shift']);
  await isAt(first, 20, 210);
  await shows(first, [30, 220], GREEN);
  await shows(first, [30, 260], RED);
});

test('dragging selects an area, moves or pans, depending on where and how', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  const size = page.getByTestId('selection-size');
  await dragOn(first, [60, 5], [95, 45]);
  await expect(size).toHaveText('35 × 40');
  await dragOn(first, [120, 70], [180, 120], ['ControlOrMeta']);
  await expect(size).toHaveText('60 × 50');
  await expect(changed(first)).toHaveCount(0);

  await dragOn(first, [200, 150], [210, 160], ['Space']);
  await expect(size).toHaveText('60 × 50');
  await expect(changed(first)).toHaveCount(0);
  await dragOn(first, [210, 160], [200, 150], ['Space']);

  // Escape puts back what is being dragged.
  await page.mouse.move(...(await first.at(await place(first, 200, 200))));
  await page.mouse.down();
  await page.mouse.move(...(await first.at(await place(first, 260, 260))), { steps: 4 });
  await expect(changed(first)).toBeVisible();
  await first.press('Escape');
  await expect(changed(first)).toHaveCount(0);
  await page.mouse.move(...(await first.at(await place(first, 280, 280))));
  await page.mouse.up();
  await expect(changed(first)).toHaveCount(0);

  // Undoing selects the layer again instead of the area.
  await dragOn(first, [30, 30], [80, 230]);
  await dragOn(first, [120, 70], [180, 120], ['ControlOrMeta']);
  await isAt(first, 120, 70);
  await first.press('ControlOrMeta+z');
  await expect(size).toHaveText('30 × 20');
  await isAt(first, 20, 20);

  await clickAt(first, 60, 5);
  await expect.poll(() => first.selected()).toEqual(['Background']);
  await first.press('ArrowRight');
  await expect(page.getByText('is locked in the file')).toBeVisible();
  await isAt(first, 0, 0);
  await first.fill('X position', '10');
  await expect(changed(first)).toBeVisible();
});

test('the order and the groups change by dragging in the list', async ({ first, folder }) => {
  await openInViewer(first, folder, psd('poster.psd'));
  const row = (name: string, at = 0) => first.layer(name).nth(at);
  const onto = async (source: string, target: string, y: number, at = 0) =>
    row(source, at).dragTo(row(target), { targetPosition: { x: 60, y } });
  await onto('Background', 'a/b:c?', 2);
  expect(await first.outline()).toEqual(['Secret', 'Background', 'a/b:c?', 'icon', 'Popup']);
  await shows(first, [200, 150], WHITE);
  await first.press('ControlOrMeta+z');
  await shows(first, [200, 150], BLUE);

  await onto('a/b:c?', 'Popup', 16);
  expect(await first.outline()).toEqual([
    'Secret',
    'icon',
    'Popup',
    '-a/b:c?',
    '-icon',
    '-Nút Đóng',
    '-Panel',
    'Background',
  ]);
  // Its pixels stay where they were.
  await shows(first, [30, 70], RED);
  await isAt(first, 20, 60);
  await onto('Panel', 'a/b:c?', 2);
  await shows(first, [130, 90], BLUE);
  await onto('Panel', 'Secret', 2);
  expect((await first.outline())[0]).toBe('Panel');
  await expect(changed(first)).toBeVisible();
  for (let step = 0; step < 3; step += 1) await first.press('ControlOrMeta+z');
  await expect(changed(first)).toHaveCount(0);
});

test('exports are of the new arrangement, and those of one layer stay the same', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, psd('poster.psd'));
  await expect(exportButton(first)).toHaveText('Export whole canvas');
  await clickAt(first, 245, 80);
  await expect.poll(() => first.selected()).toEqual(['Nút Đóng']);
  const before = await downloaded(first, () => exportButton(first).click());
  await dragOn(first, [245, 80], [345, 80]);
  await isAt(first, 340, 60);
  const after = await downloaded(first, () => exportButton(first).click());
  expect(sha256(after.bytes)).toBe(sha256(before.bytes));

  await first.layer('Popup').click();
  const popup = pngAt((await downloaded(first, () => exportButton(first).click())).bytes);
  expect(popup.size).toEqual([279, 200]);
  expect(near(popup.at(245, 30), RED)).toBe(true);

  await first.press('Escape');
  const whole = await downloaded(first, () => exportButton(first).click());
  expect(whole.name).toBe('poster.png');
  const canvas = pngAt(whole.bytes);
  expect(canvas.size).toEqual([400, 300]);
  expect(near(canvas.at(345, 80), RED)).toBe(true);
  expect(near(canvas.at(245, 80), BLUE)).toBe(true);

  await dragOn(first, [320, 40], [390, 120], ['ControlOrMeta']);
  const area = pngAt((await downloaded(first, () => exportButton(first).click())).bytes);
  expect(area.size).toEqual([70, 80]);
  expect(near(area.at(25, 40), RED)).toBe(true);
});

test('clipping and masks still work after moving', async ({ first, folder }) => {
  const file = psd('stack.psd', [
    box('Background', 0, 0, 400, 300, WHITE, { protected: { position: true } }),
    box('Base', 50, 50, 100, 100, RED),
    box('Shade', 100, 100, 100, 100, GREEN, { clipping: true }),
    {
      name: 'Window',
      mask: { left: 250, top: 50, right: 300, bottom: 100, defaultColor: 0 },
      maskPaint: () => 255,
      children: [box('Picture', 240, 40, 120, 120, BLUE)],
    },
  ]);
  await openInViewer(first, folder, file);
  await shows(first, [140, 140], GREEN);
  await shows(first, [160, 140], WHITE);
  await dragOn(first, [60, 60], [90, 90]);
  // More of the clipped layer is seen now, and only on what it is clipped to.
  await shows(first, [170, 170], GREEN);
  await shows(first, [190, 190], WHITE);
  await shows(first, [60, 60], WHITE);

  await shows(first, [310, 60], WHITE);
  await dragOn(first, [260, 60], [280, 60]);
  expect(await first.selected()).toEqual(['Picture']);
  await shows(first, [252, 60], WHITE);
  await shows(first, [280, 60], BLUE);
  await first.press('ControlOrMeta+z');
  await first.layer('Window').click();
  await dragOn(first, [260, 60], [320, 160]);
  await shows(first, [320, 160], BLUE);
  await shows(first, [365, 160], WHITE);
  await shows(first, [260, 60], WHITE);
});

test('asks before an arrangement is lost', async ({ first, folder }) => {
  await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  const dialog = page.getByRole('dialog', { name: 'Leave without your arrangement?' });
  const back = page.getByRole('button', { name: 'Back to folder' });
  await dragOn(first, [30, 30], [80, 230]);
  await back.click();
  await dialog.getByRole('button', { name: 'Stay' }).click();
  await shows(first, [80, 230], GREEN);

  await page.evaluate(() => window.history.back());
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/psd\/[0-9a-f-]{36}$/);
  await dialog.getByRole('button', { name: 'Stay' }).click();
  await shows(first, [80, 230], GREEN);

  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await dialog.getByRole('button', { name: 'Stay' }).click();

  // The browser asks when the tab is closed or loaded again.
  const asked = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const question = await asked;
  expect(question.type()).toBe('beforeunload');
  await question.dismiss();

  await page.evaluate(() => window.history.back());
  await dialog.getByRole('button', { name: 'Leave' }).click();
  await expect(card(first, 'poster.psd')).toBeVisible();

  await card(first, 'poster.psd').dblclick();
  await layersAreDrawn(first);
  await shows(first, [30, 30], GREEN);
  await back.click();
  await expect(card(first, 'poster.psd')).toBeVisible();
});

test('downloads do not count as leaving', async ({ first, folder }) => {
  const file = psd('poster.psd');
  await openInViewer(first, folder, file);
  const { page } = first;
  await dragOn(first, [30, 30], [80, 230]);
  const questions: string[] = [];
  page.on('dialog', async (dialog) => {
    questions.push(dialog.type());
    await dialog.accept();
  });
  const picture = page.getByRole('button', { name: 'Download PNG' });
  expect((await downloaded(first, () => picture.click())).name).toBe('icon.png');
  const original = page.getByRole('button', { name: 'Original' });
  const { bytes } = await downloaded(first, () => original.click());
  expect(sha256(bytes)).toBe(sha256(file.buffer));
  await shows(first, [80, 230], GREEN);
  // In WebKit the test has to follow these links as if they led to another page.
  if (page.context().browser()!.browserType().name() !== 'webkit') expect(questions).toEqual([]);
});

test('an arrangement stays when somebody replaces the file', async ({ first, second, folder }) => {
  const id = await openInViewer(first, folder, psd('shared.psd'));
  await goTo(second, `/psd/${id}`);
  await layersAreDrawn(second);
  await dragOn(second, [30, 30], [80, 230]);
  await first.page.getByRole('button', { name: 'Back to folder' }).click();
  const input = first.page.getByLabel('Photoshop files', { exact: true });
  await input.setInputFiles({
    ...psd('shared.psd', [box('Brand new', 40, 40, 100, 80, RED)]),
    mimeType: 'image/vnd.adobe.photoshop',
  });
  await first.page.getByRole('dialog').getByRole('button', { name: 'Replace' }).click();
  const show = second.page.getByRole('button', { name: 'Show new version' });
  await expect(show).toBeVisible({ timeout: 20_000 });
  await shows(second, [80, 230], GREEN);
  // What is open can still be exported, also a layer that was hidden until now.
  await second.layer('Secret').getByRole('button', { name: 'Show Secret' }).click();
  await shows(second, [200, 290], RED);
  await second.press('Escape');
  const whole = pngAt((await downloaded(second, () => exportButton(second).click())).bytes);
  expect(near(whole.at(80, 230), GREEN)).toBe(true);
  expect(near(whole.at(200, 290), RED)).toBe(true);

  // The server has the new file only, so nothing of the old one can be dragged from there.
  const started = await dragStartOf(second, () =>
    second.layer('icon').first().dragTo(second.canvas),
  );
  expect(started!.DownloadURL).toBe('');
  await show.click();
  await expect(second.layer('Brand new')).toBeVisible();
  await layersAreDrawn(second);
  await expect(changed(second)).toHaveCount(0);
});

test('a layer or group is dragged out of the window as a picture', async ({
  first,
  visit,
  folder,
}) => {
  const id = await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  const { origin } = new URL(page.url());
  await clickAt(first, 245, 80);
  await expect(first.layer('Nút Đóng')).toBeVisible();
  const outline = await first.outline();
  const dragRow = (name: string) =>
    dragStartOf(first, () => first.layer(name).dragTo(first.canvas));
  const ring = await dragRow('Nút Đóng');
  // What is inside of the window goes on as before.
  expect(await first.outline()).toEqual(outline);
  await expect(changed(first)).toHaveCount(0);
  expect(ring!['application/x-psd-layers']).toBeTruthy();

  const picture = page.getByRole('group', { name: 'Picture of the layer' });
  const button = picture.getByRole('button', { name: 'Download PNG' });
  if (!hasDragOut(first)) {
    expect(ring!.DownloadURL).toBe('');
    await expect(picture).toHaveAttribute('draggable', 'false');
    await expect(picture).not.toContainText('Drag');
  } else {
    const parse = (value: string) => /^image\/png:([^:]+):(https?:.+)$/.exec(value)!.slice(1);
    const [name, url] = parse(ring!.DownloadURL!) as [string, string];
    expect(name.normalize('NFC')).toBe('Nút Đóng.png');
    expect(new URL(url).origin).toBe(origin);
    const reply = await page.context().request.get(url);
    expect(reply.headers()['content-type']).toBe('image/png');
    expect(pngAt(await reply.body()).size).toEqual([38, 38]);
    // The address works for people who are signed in only.
    const stranger = await visit({ path: '/login' });
    expect((await stranger.page.context().request.get(url)).status()).toBe(401);

    await expect(picture).toContainText('Drag to the desktop');
    const tile = await dragStartOf(first, () => picture.dragTo(first.canvas));
    expect(tile!.DownloadURL).toBe(ring!.DownloadURL);

    const popup = parse((await dragRow('Popup'))!.DownloadURL!) as [string, string];
    expect(popup[0]).toBe('Popup.png');
    expect(pngAt(await (await page.context().request.get(popup[1])).body()).size).toEqual([
      200, 200,
    ]);
  }
  await first.layer('Nút Đóng').click();
  const saved = await downloaded(first, () => button.click());
  expect(saved.name.normalize('NFC')).toBe('Nút Đóng.png');
  expect(pngAt(saved.bytes).size).toEqual([38, 38]);

  // The server does not know a group that was arranged here, so it can be downloaded only.
  await dragOn(first, [245, 80], [345, 80]);
  expect((await dragRow('Popup'))!.DownloadURL).toBe('');
  await expect(picture).toHaveAttribute('draggable', 'false');
  const arranged = await downloaded(first, () => button.click());
  expect(arranged.name).toBe('Popup.png');
  expect(pngAt(arranged.bytes).size).toEqual([279, 200]);
  const nodeId = await first.layer('Popup').getAttribute('data-layer-id');
  const original = await page.context().request.get(`/api/psds/${id}/nodes/${nodeId}`);
  expect(pngAt(await original.body()).size).toEqual([200, 200]);
});
