import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Download, Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';
import { makePsd, type MadeLayer } from '../../packages/engine/io/psd/src/samples.js';
import { expect, goTo, test as base, type Person } from './app.js';

export { goTo };

export type Folder = { id: string; name: string };
export type UploadedFile = { name: string; buffer: Buffer };
type Rgba = readonly [number, number, number, number];

export const RED: Rgba = [230, 40, 40, 255];
export const GREEN: Rgba = [40, 200, 90, 255];
export const BLUE: Rgba = [40, 90, 230, 255];
export const WHITE: Rgba = [255, 255, 255, 255];
export const CLEAR: Rgba = [0, 0, 0, 0];

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export function box(
  name: string,
  left: number,
  top: number,
  width: number,
  height: number,
  paint: MadeLayer['paint'],
  more: Partial<MadeLayer> = {},
): MadeLayer {
  return { name, left, top, right: left + width, bottom: top + height, paint, ...more };
}

/** What the document of the viewer tests looks like, from back to front. 400 × 300 pixels. */
export const DOCUMENT: MadeLayer[] = [
  // Locked, like the one that Photoshop makes.
  box('Background', 0, 0, 400, 300, WHITE, { protected: { position: true } }),
  {
    name: 'Popup',
    children: [
      box('Panel', 100, 50, 200, 200, BLUE),
      // A ring: transparent in the middle and around it.
      box('Nút Đóng', 240, 60, 40, 40, (x, y) => {
        const distance = Math.hypot(x - 19.5, y - 19.5);
        return distance < 19 && distance > 10 ? RED : CLEAR;
      }),
      box('icon', 120, 80, 30, 20, GREEN),
    ],
  },
  box('icon', 20, 20, 30, 20, GREEN),
  box('a/b:c?', 20, 60, 30, 20, RED),
  box('Secret', 0, 260, 400, 40, RED, { hidden: true }),
];

export function psd(name: string, layers = DOCUMENT, width = 400, height = 300): UploadedFile {
  return { name, buffer: Buffer.from(makePsd(width, height, layers, { composite: WHITE })) };
}

export const near = (color: number[], expected: readonly number[], within = 3) =>
  color.every((value, channel) => Math.abs(value - expected[channel]!) <= within);

/** Where a pixel of the document is on the canvas. At 100% it is centred. */
export async function place(person: Person, x: number, y: number): Promise<[number, number]> {
  const view = (await person.canvas.boundingBox())!;
  return [Math.round(view.width / 2 - 200) + x, Math.round(view.height / 2 - 150) + y];
}
export const colorAt = async (person: Person, x: number, y: number) =>
  person.colorAt(await place(person, x, y));
export const clickAt = async (person: Person, x: number, y: number, keys: string[] = []) =>
  person.click(await place(person, x, y), { keys });
export const exportButton = ({ page }: Person) =>
  page.getByRole('region', { name: 'Export' }).getByRole('button', { name: /^Export/ });

/** Every content is different, so that files do not share their pictures. */
let seed = 0;
export function smallPsd(name: string): UploadedFile {
  seed += 1;
  const color = [seed % 256, Date.now() % 256, (Date.now() >> 8) % 256, 255] as const;
  return psd(name, [box('Only', 0, 0, 16, 16, color)], 16, 16);
}

type Fixtures = { folder: Folder };

/** A folder of its own for every test, which is deleted afterwards. */
export const test = base.extend<Fixtures>({
  folder: async ({ first }, use) => {
    const { request } = first.page.context();
    const name = `Test ${Date.now()}`;
    const made = await request.post('/api/projects', { data: { name } });
    const folder = (await made.json()) as Folder;
    await use(folder);
    // Pages that show the folder would ask for it again once it is gone.
    const contexts = first.page.context().browser()!.contexts();
    for (const page of contexts.flatMap((context) => context.pages()))
      await page.goto('about:blank');
    await request.delete(`/api/projects/${folder.id}`);
  },
});

export async function openFolder(person: Person, { id, name }: Folder): Promise<void> {
  const { page } = person;
  await goTo(person, new URL(`/psd/folder/${id}`, page.url()).href);
  await expect(page.locator('.crumb .cur')).toHaveText(name);
}

export function upload({ page }: Person, files: UploadedFile[]): Promise<void> {
  return page
    .getByLabel('Photoshop files', { exact: true })
    .setInputFiles(files.map((file) => ({ ...file, mimeType: 'image/vnd.adobe.photoshop' })));
}

export function card({ page }: Person, name: string) {
  return page.getByRole('article', { name: `${name}, Photoshop file`, exact: true });
}

export async function expectReady(person: Person, ...names: string[]): Promise<void> {
  for (const name of names)
    await expect(card(person, name)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
}

/** Uploads a file and opens it in the viewer, with its layers drawn. */
export async function openInViewer(
  person: Person,
  folder: Folder,
  file: UploadedFile,
): Promise<string> {
  await openFolder(person, folder);
  await upload(person, [file]);
  await expectReady(person, file.name);
  await card(person, file.name).dblclick();
  await expect(person.page).toHaveURL(/\/psd\/[0-9a-f-]{36}$/);
  await layersAreDrawn(person);
  await person.page.getByRole('button', { name: 'Close uploads' }).click();
  return person.page.url().split('/').at(-1)!;
}

export async function layersAreDrawn(person: Person): Promise<void> {
  await expect(person.canvas).toHaveAttribute('data-shows', 'layers', { timeout: 20_000 });
}

/**
 * WebKit fetches links with a `download` attribute outside the page, where the test certificate is
 * not accepted. Without the attribute it saves the same address through the page.
 */
async function acceptCertificate({ page }: Person): Promise<void> {
  if (page.context().browser()?.browserType().name() !== 'webkit') return;
  await page.evaluate(() => {
    const onClick = ({ target }: MouseEvent) => {
      if (target instanceof HTMLAnchorElement && target.protocol === 'https:')
        target.removeAttribute('download');
    };
    document.addEventListener('click', onClick, { capture: true });
  });
}

/** Saves what a click downloads. */
export async function downloaded(person: Person, click: () => Promise<unknown>) {
  const { page } = person;
  await acceptCertificate(person);
  const download = page.waitForEvent('download');
  const shown = page.waitForEvent('popup');
  // Whichever does not come is given up when the page closes.
  download.catch(() => undefined);
  shown.catch(() => undefined);
  await click();
  return Promise.race([download.then(readDownload), shown.then(readShown)]);
}

async function readDownload(download: Download) {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

/** Firefox saves a WebP and then shows the saved file in a new tab, without telling the test. */
async function readShown(tab: Page) {
  await tab.waitForURL(/^file:/);
  const path = fileURLToPath(tab.url());
  await tab.close();
  return { name: basename(path), bytes: await readFile(path) };
}

export function unzip(bytes: Uint8Array): Map<string, Buffer> {
  return new Map(
    Object.entries(unzipSync(bytes)).map(([name, content]) => [name, Buffer.from(content)]),
  );
}

export function pngAt(bytes: Buffer) {
  const { width, height, data } = PNG.sync.read(bytes);
  const at = (x: number, y: number) => [
    ...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4),
  ];
  return { size: [width, height], at };
}

/** Reads any picture with the browser, as a JPG has no other reader here. */
export function decode({ page }: Person, bytes: Buffer, type: string, points: [number, number][]) {
  return page.evaluate(
    async ([content, mime, places]) => {
      const binary = Uint8Array.from(atob(content), (character) => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([binary], { type: mime }));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return {
        size: [bitmap.width, bitmap.height],
        colors: places.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data]),
      };
    },
    [bytes.toString('base64'), type, points] as const,
  );
}

export { expect };

/** Whether the browser can save something that is dragged out of its window. */
export const hasDragOut = ({ page }: Person) =>
  page.context().browser()!.browserType().name() === 'chromium';

/** Drags with the mouse and returns what the page gives to the browser for it. */
export async function dragStartOf({ page }: Person, drag: () => Promise<unknown>) {
  await page.evaluate(() => {
    const seen = window as unknown as { dragged?: Record<string, string> };
    seen.dragged = undefined;
    document.addEventListener(
      'dragstart',
      ({ dataTransfer }) => {
        const types = [...dataTransfer!.types].map((type) => [type, dataTransfer!.getData(type)]);
        seen.dragged = {
          ...Object.fromEntries(types),
          // Browsers list this one in small letters.
          DownloadURL: dataTransfer!.getData('DownloadURL'),
        };
      },
      { once: true },
    );
  });
  await drag();
  return page.evaluate(() => (window as unknown as { dragged?: Record<string, string> }).dragged);
}
