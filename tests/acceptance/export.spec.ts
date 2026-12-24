import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Download } from '@playwright/test';
import { Resvg } from '@resvg/resvg-js';
import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';
import { expect, test, type Person } from './app.js';

type Cell = { name: string; x: number; y: number; width: number; height: number };
type Samples = {
  copied: object;
  cells: Cell[];
  size: { width: number; height: number };
  photo: { width: number; height: number; pixels: number[] };
};
type Compare = (
  a: Uint8Array,
  b: Uint8Array,
  marks: Uint8Array | null,
  width: number,
  height: number,
  options: { threshold: number },
) => number;

const root = join(__dirname, '../..');
/** Where to keep the exported files, for looking at them. */
const keep = process.env.EXPORT_DIR;

function readSamples(): Samples {
  const args = ['exec', 'tsx', 'tests/acceptance/print-samples.mts'];
  const text = execFileSync('pnpm', args, { cwd: root, encoding: 'utf8', maxBuffer: 1e8 });
  return JSON.parse(text) as Samples;
}

/** Pastes the samples with a picture that is really stored, so that every part of the app is used. */
async function placeSamples(person: Person, { copied, photo }: Samples): Promise<void> {
  const image = new PNG({ width: photo.width, height: photo.height });
  image.data.set(photo.pixels);
  const response = await person.page.request.post('/api/blobs', {
    data: PNG.sync.write(image),
    headers: { 'content-type': 'application/octet-stream' },
  });
  expect(response.status()).toBe(201);
  const { hash } = (await response.json()) as { hash: string };
  const content = JSON.stringify(copied).replaceAll('"photo"', JSON.stringify(hash));
  await person.page.evaluate((text) => localStorage.setItem('ds-clipboard', text), content);
  await person.canvas.focus();
  await person.press('ControlOrMeta+v');
  await expect(person.layer('Samples')).toBeVisible();
  await person.fill('X position', '20');
  await person.fill('Y position', '20');
}

const toasts = (person: Person) => person.page.locator('.toast-host');
const panel = (person: Person) => person.page.getByRole('region', { name: 'Export' });
const add = (person: Person) => panel(person).getByLabel('Add export setting').click();

async function choose(person: Person, what: 'size' | 'format', row: number, value: string) {
  await panel(person).getByLabel(new RegExp(`^Export ${what}`)).nth(row).click();
  await person.page.getByRole('menuitemcheckbox', { name: value, exact: true }).click();
}

async function downloadAfter(person: Person, start: () => Promise<unknown>): Promise<Download> {
  const download = person.page.waitForEvent('download');
  await start();
  return download;
}
async function save(download: Download): Promise<{ name: string; bytes: Buffer }> {
  const name = download.suggestedFilename();
  if (keep) await download.saveAs(join(keep, name));
  return { name, bytes: await readFile((await download.path())!) };
}
const exportSelection = async (person: Person) =>
  save(
    await downloadAfter(person, () =>
      panel(person).getByRole('button', { name: /^Export (?!size|format)/ }).click(),
    ),
  );

/** The part of the pixels that differ, for the whole picture and for each sample. */
async function difference(a: PNG, b: PNG, cells: Cell[]) {
  const { default: pixelmatch } = (await import('pixelmatch')) as unknown as { default: Compare };
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  const share = (cell: Omit<Cell, 'name'>) => {
    const [one, two] = [a, b].map((image) => {
      const part = new PNG({ width: cell.width, height: cell.height });
      PNG.bitblt(image, part, cell.x, cell.y, cell.width, cell.height, 0, 0);
      return part.data;
    });
    return (
      pixelmatch(one!, two!, null, cell.width, cell.height, { threshold: 0.1 }) /
      (cell.width * cell.height)
    );
  };
  const each = cells.map((cell) => ({ name: cell.name, share: share(cell) }));
  each.sort((first, second) => second.share - first.share);
  return { all: share({ x: 0, y: 0, width: a.width, height: a.height }), worst: each.slice(0, 3) };
}

test('exports what the canvas shows', async ({ visit }, testInfo) => {
  test.setTimeout(90_000);
  const samples = readSamples();
  const person = await visit({ signInAs: 1 });
  await person.page.setViewportSize({ width: 2200, height: 1200 });
  await person.createEmptyFile();
  await placeSamples(person, samples);
  await add(person);
  // Some browsers have two pixels for each unit on the screen.
  const scale = await person.page.evaluate(() => window.devicePixelRatio);
  await choose(person, 'size', 0, `${scale}x`);
  const png = PNG.sync.read((await exportSelection(person)).bytes);
  const { width, height } = samples.size;
  expect([png.width, png.height]).toEqual([width * scale, height * scale]);
  const cells = samples.cells.map(({ name, ...cell }) => ({
    name,
    x: cell.x * scale,
    y: cell.y * scale,
    width: cell.width * scale,
    height: cell.height * scale,
  }));

  await choose(person, 'format', 0, 'SVG');
  const svg = await exportSelection(person);
  await choose(person, 'format', 0, 'PDF');
  const pdf = await exportSelection(person);
  await choose(person, 'format', 0, 'JPG');
  const jpg = await exportSelection(person);
  const suffix = scale === 1 ? '' : `@${scale}x`;
  expect([svg.name, pdf.name, jpg.name]).toEqual(['Samples.svg', 'Samples.pdf', `Samples${suffix}.jpg`]);
  expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect([...jpg.bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  await expect(toasts(person)).toContainText('Emoji were exported as pictures.');

  await person.canvas.focus();
  await person.press('Escape');
  await expect.poll(() => person.selected()).toEqual([]);
  await person.page.mouse.move(1, 1);
  await expect(toasts(person)).toHaveText('');
  const [x, y] = await person.at([20, 20]);
  const screen = PNG.sync.read(
    await person.page.screenshot({ clip: { x, y, ...samples.size } }),
  );
  const canvas = await difference(png, screen, cells);
  const drawn = new Resvg(svg.bytes.toString(), {
    fitTo: { mode: 'zoom', value: scale },
    font: { loadSystemFonts: false },
  }).render();
  const vector = await difference(png, PNG.sync.read(drawn.asPng()), cells);
  const text = JSON.stringify({ canvas, svg: vector }, null, 1);
  await testInfo.attach('difference', { body: text });
  if (keep) console.log(testInfo.project.name, text);
  expect(canvas.all, text).toBeLessThan(0.005);
  expect(canvas.worst[0]!.share, text).toBeLessThan(0.01);
  expect(vector.all, text).toBeLessThan(0.01);
});

test('keeps the export settings for everyone and after a reload', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.draw('r', [100, 100], [200, 160]);
  await add(first);
  await add(first);
  await expect(panel(first).getByLabel('Export suffix').nth(1)).toHaveValue('@2x');
  await choose(first, 'size', 1, '4x');
  await panel(first).getByLabel('Export suffix').nth(1).fill('-lớn');
  await panel(first).getByLabel('Export suffix').nth(1).press('Enter');
  const check = async (person: Person) => {
    await expect(panel(person).getByLabel('Export size: 1x')).toBeVisible();
    await expect(panel(person).getByLabel('Export size: 4x')).toBeVisible();
    await expect(panel(person).getByLabel('Export suffix').nth(1)).toHaveValue('-lớn');
  };
  await second.layer('Rectangle').click();
  await check(second);
  await expect(first.status).toHaveText('Saved');
  await second.page.reload();
  await second.isReady();
  await second.layer('Rectangle').click();
  await check(second);

  await panel(second).getByLabel('Remove export').nth(1).click();
  await expect(panel(first).getByLabel('Export suffix')).toHaveCount(1);
  await second.canvas.focus();
  await second.press('ControlOrMeta+z');
  await check(first);
});

test('exports several layers and sizes in one zip file, see-through where nothing is', async ({
  first,
}) => {
  await first.createEmptyFile();
  await first.draw('o', [100, 100], [160, 160]);
  await add(first);
  await add(first);
  await first.draw('r', [200, 100], [240, 120]);
  await first.press('ControlOrMeta+a');
  await expect(panel(first).getByText('Click + to replace mixed content')).toBeVisible();
  await first.press('ControlOrMeta+Shift+e');
  const dialog = first.page.getByRole('dialog', { name: 'Export' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(3);
  await expect(dialog.getByRole('img', { name: 'Preview' })).toHaveCount(3);
  await dialog.getByText('Rectangle.png').click();
  await expect(dialog.getByRole('button', { name: 'Export 2 files' })).toBeVisible();
  await dialog.getByText('Rectangle.png').click();
  const { name, bytes } = await save(
    await downloadAfter(first, () => dialog.getByRole('button', { name: 'Export 3 files' }).click()),
  );
  expect(name).toBe('Page 1.zip');
  const files = unzipSync(new Uint8Array(bytes));
  expect(Object.keys(files).sort()).toEqual(['Ellipse.png', 'Ellipse@2x.png', 'Rectangle.png']);
  await expect(dialog).toBeHidden();
  const small = PNG.sync.read(Buffer.from(files['Ellipse.png']!));
  const large = PNG.sync.read(Buffer.from(files['Ellipse@2x.png']!));
  expect([small.width, small.height, large.width]).toEqual([60, 60, 120]);
  const alpha = (image: PNG, x: number, y: number) => image.data[(y * image.width + x) * 4 + 3];
  expect([alpha(small, 0, 0), alpha(small, 30, 30)]).toEqual([0, 255]);
});

test('shows a preview that follows changes and tells when nothing can be exported', async ({
  first,
}) => {
  await first.createEmptyFile();
  await first.draw('r', [100, 100], [200, 150]);
  await add(first);
  await panel(first).getByRole('button', { name: 'Preview' }).click();
  const preview = panel(first).getByRole('img', { name: 'Preview' });
  const ratio = () =>
    preview.evaluate((image: HTMLImageElement) => image.naturalWidth / image.naturalHeight);
  await expect.poll(ratio).toBeCloseTo(2, 1);
  await first.fill('Width', '50');
  await expect.poll(ratio).toBeCloseTo(1, 1);
  await first.canvas.focus();
  await first.press('ControlOrMeta+Shift+h');
  await expect(panel(first).getByText('Hidden')).toBeVisible();
  await panel(first).getByRole('button', { name: 'Export Rectangle' }).click();
  await expect(toasts(first)).toContainText('“Rectangle” is hidden');
  await expect(panel(first).getByRole('button', { name: 'Export Rectangle' })).toBeEnabled();
});

test('copies layers as PNG and SVG for other programs', async ({ first }, testInfo) => {
  if (testInfo.project.name === 'chromium')
    await first.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // Other tests use the same clipboard, so what is copied is recognised by its size.
  const width = 40 + (randomBytes(1)[0]! % 60);
  await first.createEmptyFile();
  // Reading the clipboard is only allowed in one of the browsers, so look at what is handed over.
  await first.page.evaluate(() => {
    const write = navigator.clipboard.write.bind(navigator.clipboard);
    navigator.clipboard.write = (items) => {
      Object.assign(window, { copied: items });
      return write(items);
    };
  });
  const copied = (type: string) =>
    first.page.evaluate(async (type) => {
      const [item] = (window as unknown as { copied: ClipboardItem[] }).copied;
      return [...new Uint8Array(await (await item!.getType(type)).arrayBuffer())];
    }, type);
  await first.draw('r', [100, 100], [100 + width, 130]);
  await first.press('ControlOrMeta+Shift+c');
  await expect(toasts(first)).toContainText('Copied as PNG');
  const image = PNG.sync.read(Buffer.from(await copied('image/png')));
  expect([image.width, image.height]).toEqual([width, 30]);

  await first.click([110, 110], { button: 'right' });
  await first.page.getByRole('menuitem', { name: 'Copy as SVG' }).click();
  await expect(toasts(first)).toContainText('Copied as SVG');
  expect(Buffer.from(await copied('text/plain')).toString()).toContain(`viewBox="0 0 ${width} 30"`);
});
