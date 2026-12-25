import type { Person } from './app.js';
import {
  BLUE,
  box,
  card,
  clickAt,
  colorAt,
  decode,
  downloaded,
  expect,
  expectReady,
  exportButton,
  goTo,
  GREEN,
  layersAreDrawn,
  near,
  openFolder,
  openInViewer,
  place,
  pngAt,
  psd,
  RED,
  sha256,
  test,
  unzip,
  upload,
  WHITE,
} from './psd.js';

const zoomText = ({ page }: Person) => page.getByRole('button', { name: /^Zoom/ }).innerText();
const choose = async ({ page }: Person, row: number, field: 'Size' | 'Format', value: string) => {
  const setting = page.getByRole('group', { name: `Export setting ${row}` });
  await setting.getByRole('button', { name: new RegExp(`^${field}`) }).click();
  await page.getByRole('menuitemcheckbox', { name: value }).click();
};

test('the stored picture comes first, then the layers in view, then the others', async ({
  first,
  folder,
}) => {
  const { page } = first;
  const dots = (name: string, left: number, top: number, red: number) =>
    Array.from({ length: 12 }, (_, i) =>
      box(`${name} ${i}`, left + (i % 4) * 10, top + Math.floor(i / 4) * 10, 8, 8, [
        red,
        i * 20,
        90,
        255,
      ]),
    );
  const file = psd('dots.psd', [...dots('Far', 10, 10, 200), ...dots('Near', 350, 260, 60)]);
  await openFolder(first, folder);
  await upload(first, [file]);
  await expectReady(first, file.name);
  const asked: string[] = [];
  let letThrough = () => {};
  const isOpen = new Promise<void>((resolve) => (letThrough = resolve));
  await page.route('**/pictures/*', async (route) => {
    asked.push(/pictures\/(\w+)/.exec(route.request().url())![1]!);
    await isOpen;
    await route.continue();
  });
  await card(first, file.name).dblclick();
  await expect.poll(() => asked.length).toBe(8);
  await expect(first.canvas).toHaveAttribute('data-shows', 'preview');
  expect(near(await colorAt(first, 200, 150), WHITE)).toBe(true);

  const [x, y] = await place(first, 370, 275);
  const canvas = (await first.canvas.boundingBox())!;
  await page.mouse.move(canvas.x + x, canvas.y + y);
  await page.keyboard.down('Control');
  for (let notch = 0; notch < 10; notch += 1) await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => Number.parseInt(await zoomText(first), 10)).toBeGreaterThan(400);
  letThrough();
  await layersAreDrawn(first);
  await expect.poll(() => asked.length).toBe(24);
  const id = page.url().split('/').at(-1)!;
  const { children } = (await (await page.request.get(`/api/psds/${id}/manifest`)).json()) as {
    children: { name: string; picture: { hash: string } }[];
  };
  const names = asked.map((hash) => children.find(({ picture }) => picture.hash === hash)!.name);
  expect(names.slice(0, 8).every((name) => name.startsWith('Far'))).toBe(true);
  expect(names.slice(8, 20).every((name) => name.startsWith('Near'))).toBe(true);

  await first.press('Shift+1');
  const firstDot = [200, 0, 90, 255];
  await expect.poll(async () => near(await colorAt(first, 13, 13), firstDot)).toBe(true);

  // Scrolling moves the picture, and the hand takes it back.
  const [dotX, dotY] = await place(first, 13, 13);
  await page.mouse.wheel(60, 40);
  const isDotAt = async (left: number, top: number) =>
    near(await first.colorAt([left, top]), firstDot);
  await expect.poll(() => isDotAt(dotX - 60, dotY - 40)).toBe(true);
  await first.press('h');
  await page.mouse.move(canvas.x + 300, canvas.y + 300);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 360, canvas.y + 340, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => isDotAt(dotX, dotY)).toBe(true);
});

test('layers can be switched off and on, for this visit only', async ({ first, folder }) => {
  await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  await expect(page.getByRole('region', { name: 'File' })).toContainText('400 × 300');
  expect(await first.outline()).toEqual(['Secret', 'a/b:c?', 'icon', 'Popup', 'Background']);
  expect(near(await colorAt(first, 200, 150), BLUE)).toBe(true);

  await first.layer('Popup').getByRole('button', { name: 'Hide Popup' }).click();
  await expect.poll(async () => near(await colorAt(first, 200, 150), WHITE)).toBe(true);
  await expect(page.getByText('Visibility changed')).toBeVisible();
  await first.layer('Secret').getByRole('button', { name: 'Show Secret' }).click();
  await expect.poll(async () => near(await colorAt(first, 200, 280), RED)).toBe(true);

  await page.getByRole('button', { name: 'Reset' }).click();
  await expect.poll(async () => near(await colorAt(first, 200, 150), BLUE)).toBe(true);
  await expect(page.getByText('Visibility changed')).toHaveCount(0);

  await first.layer('Popup').getByRole('button', { name: 'Hide Popup' }).click();
  await page.reload();
  await layersAreDrawn(first);
  expect(near(await colorAt(first, 200, 150), BLUE)).toBe(true);
});

test('a click picks the layer whose pixel is under it', async ({ first, folder }) => {
  await openInViewer(first, folder, psd('poster.psd'));
  // On the ring, and then through the hole in it.
  await clickAt(first, 245, 80);
  await expect.poll(() => first.selected()).toEqual(['Nút Đóng']);
  await clickAt(first, 260, 80);
  await expect.poll(() => first.selected()).toEqual(['Panel']);
  await expect(first.page.getByTestId('selection-size')).toHaveText('200 × 200');
  await clickAt(first, 30, 30, ['Shift']);
  await expect.poll(() => first.selected()).toEqual(['icon', 'Panel']);
  await first.press('Escape');
  await expect.poll(() => first.selected()).toEqual([]);

  await first.layer('a/b:c?').click();
  await first.layer('Popup').click({ modifiers: ['Shift'] });
  await expect.poll(() => first.selected()).toEqual(['a/b:c?', 'icon', 'Popup']);
  await first
    .layer('icon')
    .first()
    .click({ modifiers: ['ControlOrMeta'] });
  await expect.poll(() => first.selected()).toEqual(['a/b:c?', 'Popup']);
});

test('several layers and sizes come as one archive', async ({ first, folder }) => {
  const id = await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  await clickAt(first, 245, 80);
  await expect(first.layer('Nút Đóng')).toBeVisible();
  await first.press('ControlOrMeta+a');
  await first.layer('Background').click({ modifiers: ['ControlOrMeta'] });
  await first.layer('Secret').click({ modifiers: ['ControlOrMeta'] });
  await first.layer('Popup').click({ modifiers: ['ControlOrMeta'] });
  for (const name of ['Nút Đóng', 'Panel'])
    await first.layer(name).click({ modifiers: ['ControlOrMeta'] });
  await first
    .layer('icon')
    .nth(1)
    .click({ modifiers: ['ControlOrMeta'] });
  await page.getByRole('button', { name: 'Add export setting' }).click();
  await expect(page.getByTestId('scale-note')).toContainText('enlarged from the 1x pixels');

  const archive = await downloaded(first, () => exportButton(first).click());
  expect(archive.name).toBe('poster.zip');
  const files = unzip(archive.bytes);
  expect([...files.keys()].sort()).toEqual(
    ['Nút Đóng', 'Panel', 'a b c', 'icon', 'icon 2']
      .flatMap((name) => [`${name}.png`, `${name}@2x.png`])
      .sort(),
  );
  for (const [name, bytes] of files) {
    if (name.includes('@2x')) continue;
    const [width, height] = pngAt(bytes).size as [number, number];
    expect(pngAt(files.get(name.replace('.png', '@2x.png'))!).size).toEqual([
      width * 2,
      height * 2,
    ]);
  }
  const ring = pngAt(files.get('Nút Đóng.png')!);
  expect(ring.at(Math.floor(ring.size[0]! / 2), Math.floor(ring.size[1]! / 2))[3]).toBe(0);

  // The same bytes the server gives for this layer.
  const nodeId = await first.layer('Nút Đóng').getAttribute('data-layer-id');
  const served = await page.context().request.get(`/api/psds/${id}/nodes/${nodeId}`);
  expect(sha256(files.get('Nút Đóng.png')!)).toBe(sha256(await served.body()));
});

test('groups can become folders, and export what is switched on', async ({ first, folder }) => {
  await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  await clickAt(first, 260, 80);
  await first.layer('Panel').getByRole('button', { name: 'Hide Panel' }).click();
  await first.layer('Popup').click();
  await first
    .layer('icon')
    .nth(1)
    .click({ modifiers: ['ControlOrMeta'] });
  await page.getByLabel('Use groups as folders').check();
  const archive = await downloaded(first, () => exportButton(first).click());
  const files = unzip(archive.bytes);
  expect([...files.keys()].sort()).toEqual(['Popup.png', 'Popup/icon.png']);
  // Without the panel only the ring and the icon are left.
  const { size } = pngAt(files.get('Popup.png')!);
  expect(size[0]).toBeLessThan(165);
  expect(size[1]).toBeLessThan(45);
});

test('an area comes in exactly its size, enlarged', async ({ first, folder }) => {
  await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  await first.drag(await place(first, 60, 30), await place(first, 360, 230));
  await expect(page.getByTestId('selection-size')).toHaveText('300 × 200');
  for (const [label, value] of [
    ['X position', '60'],
    ['Y position', '30'],
    ['Width', '300'],
    ['Height', '200'],
  ] as const)
    await expect(first.field(label)).toHaveValue(value);
  await choose(first, 1, 'Size', '3x');
  const { name, bytes } = await downloaded(first, () => exportButton(first).click());
  expect(name).toBe('poster 300x200@3x.png');
  const picture = pngAt(bytes);
  expect(picture.size).toEqual([900, 600]);
  expect(near(picture.at(30, 300), WHITE)).toBe(true);
  expect(near(picture.at(420, 400), BLUE)).toBe(true);
  await first.fill('Width', '100');
  await expect(page.getByTestId('selection-size')).toHaveText('100 × 200');
});

test('a JPG has the chosen background, and WebP is offered where it works', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, psd('poster.psd'));
  const { page } = first;
  await clickAt(first, 245, 80);
  await expect.poll(() => first.selected()).toEqual(['Nút Đóng']);
  await choose(first, 1, 'Format', 'JPG');
  await first.fill('Background color', '20C060');
  await first.fill('Quality', '95');
  const jpg = await downloaded(first, () => exportButton(first).click());
  expect(jpg.name.normalize('NFC')).toBe('Nút Đóng.jpg');
  const { size, colors } = await decode(first, jpg.bytes, 'image/jpeg', [[18, 18]]);
  expect(size).toEqual([38, 38]);
  expect(near(colors[0]!, [0x20, 0xc0, 0x60, 255], 6)).toBe(true);

  const canWrite = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) =>
        document
          .createElement('canvas')
          .toBlob((blob) => resolve(blob?.type === 'image/webp'), 'image/webp'),
      ),
  );
  await page.getByRole('button', { name: /^Format/ }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'WebP' })).toHaveCount(canWrite ? 1 : 0);
  await page.keyboard.press('Escape');
  if (!canWrite) return;
  await choose(first, 1, 'Format', 'WebP');
  const webp = await downloaded(first, () => exportButton(first).click());
  expect(webp.name.normalize('NFC')).toBe('Nút Đóng.webp');
  expect(webp.bytes.toString('latin1', 8, 12)).toBe('WEBP');
  const picture = await decode(first, webp.bytes, 'image/webp', [
    [18, 18],
    [4, 18],
  ]);
  expect(picture.colors[0]![3]).toBe(0);
  expect(near(picture.colors[1]!, RED, 12)).toBe(true);
});

test('says which layers will look different from Photoshop', async ({ first, folder }) => {
  const file = psd('effects.psd', [
    { ...psdLayer('Plain', GREEN) },
    {
      ...psdLayer('Carved', RED),
      effects: { bevel: { enabled: true, size: { units: 'Pixels', value: 4 } } },
    },
  ]);
  await openInViewer(first, folder, file);
  const { page } = first;
  await expect(
    first.layer('Carved').getByRole('img', { name: 'Bevel and emboss is not drawn' }),
  ).toBeVisible();
  const section = page.getByRole('region', { name: 'Differences from Photoshop' });
  await expect(section).toContainText('Carved');
  await first.layer('Plain').click();
  await expect(section).toHaveCount(0);
});

test('shows the new content when somebody replaces the file', async ({ first, second, folder }) => {
  const id = await openInViewer(first, folder, psd('shared.psd'));
  await goTo(second, `/psd/${id}`);
  await layersAreDrawn(second);
  await first.page.getByRole('button', { name: 'Back to folder' }).click();
  const input = first.page.getByLabel('Photoshop files', { exact: true });
  await input.setInputFiles({
    ...psd('shared.psd', [psdLayer('Brand new', RED)]),
    mimeType: 'image/vnd.adobe.photoshop',
  });
  await first.page.getByRole('dialog').getByRole('button', { name: 'Replace' }).click();
  await expect(second.layer('Brand new')).toBeVisible({ timeout: 20_000 });
  await layersAreDrawn(second);
});

function psdLayer(name: string, paint: readonly [number, number, number, number]) {
  return { name, left: 40, top: 40, right: 140, bottom: 120, paint };
}
