import { randomBytes } from 'node:crypto';
import { PNG } from 'pngjs';
import { makePsd, makeText, type MadeLayer } from '../../packages/engine/io/psd/src/samples.js';
import {
  readStructure,
  readText,
  readTree,
  within,
} from '../../packages/engine/io/psd/src/save/index.js';
import type { Person } from './app.js';
import { Disk } from './disk.js';
import {
  BLUE,
  box,
  card,
  expect,
  expectReady,
  GREEN,
  near,
  openFolder,
  RED,
  sha256,
  test,
  upload,
  WHITE,
  type Folder,
  type UploadedFile,
} from './psd.js';

const FONT = 'Inter-Regular';
const stroke = {
  ...{ enabled: true, size: { units: 'Pixels', value: 3 }, position: 'outside', opacity: 1 },
  ...{ fillType: 'color', color: { r: 230, g: 40, b: 40 } },
};
/** A document as Photoshop saves it, where every layer has a number. No two are the same file. */
function poster(more: MadeLayer[] = [], dotAt = 20): UploadedFile {
  const [r, g] = randomBytes(2) as unknown as [number, number];
  const layers = [
    box('Background', 0, 0, 400, 300, WHITE, { id: 1, protected: { position: true } }),
    box('Dot', dotAt, 20, 30, 20, GREEN, { id: 2 }),
    {
      ...{ id: 5, name: 'Card' },
      children: [
        box('Panel', 100, 100, 200, 100, BLUE, { id: 6 }),
        makeText(
          7,
          'Hello',
          { x: 120, y: 160, font: FONT, size: 40 },
          { effects: { stroke: [stroke] } as MadeLayer['effects'] },
        ),
      ],
    },
    makeText(8, 'Old', { x: 20, y: 280, font: 'Unknown-Bold' }),
    ...more,
  ];
  const content = makePsd(400, 300, layers, { composite: [r, g, 255, 255] });
  return { name: 'Poster.psd', buffer: Buffer.from(content) };
}

const bar = ({ page }: Person) => page.getByRole('region', { name: 'PSD', exact: true });
const saveButton = (person: Person) => bar(person).getByRole('button', { name: 'Save to PSD' });
const dialog = ({ page }: Person) => page.getByRole('dialog');
const words = ({ page }: Person) => page.getByRole('textbox', { name: 'Words' });
const toast = ({ page }: Person) => page.locator('.toast');
const LONG = { timeout: 20_000 };

async function openDesign(person: Person, folder: Folder): Promise<string> {
  await openFolder(person, folder);
  await expectReady(person, 'Poster.psd');
  await card(person, 'Poster.psd').click({ button: 'right' });
  await person.page.getByRole('menuitem', { name: 'Open as design file' }).click();
  await expect(person.page).toHaveURL(/\/editor\//, LONG);
  await person.isReady();
  await expect(bar(person)).toContainText('Everything is in the PSD');
  return person.page.url();
}
async function start(person: Person, folder: Folder, file = poster()): Promise<string> {
  await openFolder(person, folder);
  await upload(person, [file]);
  await expectReady(person, file.name);
  const url = await openDesign(person, folder);
  await unfold(person);
  return url;
}
const unfold = async (person: Person) => {
  await person.layer('Poster').locator('.layer__twisty').click();
  await person.layer('Card').locator('.layer__twisty').click();
};
/** Where the pixels of the document are on the canvas. The green dot tells how it is shown. */
async function placesOf(person: Person): Promise<(x: number, y: number) => [number, number]> {
  let dot: { left: number; top: number; right: number } | undefined;
  await expect
    .poll(async () => {
      const { width, height, data } = PNG.sync.read(
        await person.canvas.screenshot({ scale: 'css' }),
      );
      const found: [number, number][] = [];
      for (let at = 0; at < width * height; at += 1)
        if (near([...data.subarray(at * 4, at * 4 + 3)], GREEN))
          found.push([at % width, Math.floor(at / width)]);
      const across = found.map(([x]) => x);
      dot = { left: Math.min(...across), top: found[0]?.[1] ?? 0, right: Math.max(...across) };
      return found.length;
    })
    .toBeGreaterThan(20);
  const { left, top, right } = dot!;
  const scale = (right - left + 1) / 30;
  return (x, y) => [left + (x - 20) * scale, top + (y - 20) * scale];
}
const setWords = async (person: Person, layer: string, text: string) => {
  await person.layer(layer).click();
  await words(person).fill(text);
  await words(person).press('ControlOrMeta+Enter');
  await expect(person.page.getByText('Drawing the text…')).toHaveCount(0, LONG);
};
const moveDot = async (person: Person, x: number) => {
  await person.layer('Dot').click();
  await person.fill('X position', String(x));
  await expect(bar(person)).toContainText('not in the PSD yet');
};

type Version = {
  id: string;
  number: number;
  hash: string;
  source: string;
  isCurrent: boolean;
  isConflict: boolean;
};
const psdOf = async ({ page }: Person, folder: Folder) => {
  const reply = await page.context().request.get(`/api/projects/${folder.id}/psds`);
  return (await reply.json()).psds[0] as { id: string; hash: string };
};
const versionsOf = async (person: Person, folder: Folder): Promise<Version[]> => {
  const { id } = await psdOf(person, folder);
  return (await person.page.context().request.get(`/api/psds/${id}/versions`)).json();
};
/** The layers of a version by the number that Photoshop gave them. */
async function layersOf(person: Person, folder: Folder, version: Version) {
  const { id } = await psdOf(person, folder);
  const path = `/api/psds/${id}/versions/${version.id}/original`;
  const content = await (await person.page.context().request.get(path)).body();
  expect(sha256(content)).toBe(version.hash);
  const { records } = readStructure(new Uint8Array(content));
  const items = readTree(records).flatMap((item) => [...within(item)]);
  return new Map(items.map(({ id: layer, record }) => [layer, record]));
}
/** Somebody saves the PSD in Photoshop and uploads it. */
async function saveElsewhere(person: Person, folder: Folder, { buffer }: UploadedFile) {
  const { request } = person.page.context();
  const { id, hash: base } = await psdOf(person, folder);
  const headers = { 'content-type': 'application/octet-stream' };
  const { hash } = await (await request.post('/api/blobs', { headers, data: buffer })).json();
  const reply = await request.post(`/api/psds/${id}/versions`, { data: { hash, base, older: [] } });
  expect(reply.ok()).toBe(true);
}

test.setTimeout(90_000);

test('a design goes back into its PSD, where texts are still texts', async ({ first, folder }) => {
  const file = poster();
  await start(first, folder, file);
  const { page } = first;
  await expect(bar(first)).toContainText('Version 1');

  await moveDot(first, 60);
  // A double click on the canvas leads to the words.
  await first.canvas.focus();
  await first.layer('Hello').click();
  await expect(words(first)).toHaveValue('Hello');
  await first.press('Escape');
  await setWords(first, 'Hello', 'Xin chào');
  await expect(first.layer('Xin chào')).toBeVisible();
  await first.canvas.focus();
  await first.press('t');
  await first.click([200, 50]);
  await page.keyboard.type('Chữ mới');
  await first.press('Escape');
  await expect(bar(first)).toContainText('3 layers changed');

  await first.press('ControlOrMeta+s');
  await expect(toast(first).last()).toContainText('Saved to the PSD as version 2.', LONG);
  await expect(bar(first)).toContainText('Everything is in the PSD');
  await expect(bar(first)).toContainText('Version 2');
  await expect(bar(first)).toContainText(/Last saved by .+, just now/);

  const [current, original] = await versionsOf(first, folder);
  expect(current).toMatchObject({ number: 2, source: 'design', isCurrent: true });
  expect(original!.hash).toBe(sha256(file.buffer));
  const [before, after] = [
    await layersOf(first, folder, original!),
    await layersOf(first, folder, current!),
  ];
  expect(after.get(2)!.box).toMatchObject({ left: 60, top: 20 });
  expect(readText(after.get(7)!)).toMatchObject({ text: 'Xin chào', runs: [{ font: FONT }] });
  const added = [...after].filter(([id]) => !before.has(id));
  expect(added.map(([, record]) => readText(record)?.text)).toEqual(['Chữ mới']);
  for (const id of [1, 6, 8])
    expect({ ...after.get(id), isTarget: false }).toEqual({ ...before.get(id), isTarget: false });

  // The history says where the version came from.
  await openFolder(first, folder);
  await card(first, 'Poster.psd').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Versions', exact: true }).click();
  await expect(dialog(first)).toContainText('Saved from the web design');
});

test('a text is opened through a layer on top that is transparent there', async ({
  first,
  folder,
}) => {
  const isEdge = (x: number, y: number) => Math.min(x, y, 399 - x, 299 - y) < 8;
  const glow = box('Glow', 0, 0, 400, 300, (x, y) => [230, 40, 40, isEdge(x, y) ? 255 : 0], {
    id: 9,
  });
  await start(first, folder, poster([glow]));
  await first.canvas.focus();
  const at = await placesOf(first);
  await first.click(at(200, 110));
  expect(await first.selected()).toEqual(['Card']);
  await first.press('Escape');
  await first.click(at(3, 150));
  expect(await first.selected()).toEqual(['Glow']);
  // The way into a group is one double click, and the next one opens the text.
  const [x, y] = await first.at(at(200, 140));
  await first.page.mouse.dblclick(x, y);
  await first.page.mouse.dblclick(x, y);
  expect(await first.selected()).toEqual(['Hello']);
  await expect(words(first)).toBeFocused();
});

test('everybody works in the same design and sees the same words', async ({
  first,
  second,
  folder,
}) => {
  await openFolder(first, folder);
  await upload(first, [poster()]);
  await expectReady(first, 'Poster.psd');
  const [mine, theirs] = await Promise.all([first, second].map((each) => openDesign(each, folder)));
  expect(new URL(theirs!).pathname).toBe(new URL(mine!).pathname);
  await Promise.all([unfold(first), unfold(second)]);

  const drawn: string[] = [];
  first.page.on('request', (request) => {
    if (request.url().endsWith('/psd/words')) drawn.push(request.url());
  });
  await setWords(first, 'Hello', 'Ba');
  await expect(second.layer('Ba')).toBeVisible();
  // A second picture could arrive late and take the place of what is done next.
  expect(drawn).toHaveLength(1);
  await second.layer('Ba').click();
  await expect(words(second)).toHaveValue('Ba');
  // The stroke of the layer is in the picture that both see.
  const isRed = (color: number[]) => near(color, RED.slice(0, 3), 6);
  for (const person of [first, second])
    await expect
      .poll(async () => (await person.colorsIn([115, 125], 60, 45)).some(isRed))
      .toBe(true);

  // One undo takes the words back for everybody, and they are in the PSD again.
  await first.canvas.focus();
  await first.press('ControlOrMeta+z');
  await expect(second.layer('Hello')).toBeVisible();
  await expect(bar(second)).toContainText('Everything is in the PSD');
  await first.press('ControlOrMeta+Shift+z');
  await expect(second.layer('Ba')).toBeVisible();
  await expect(bar(second)).toContainText('1 layer changed');

  // Only the one who saves is told how it went.
  await saveButton(second).click();
  await expect(toast(second).last()).toContainText('Saved to the PSD as version 2.', LONG);
  for (const person of [first, second]) {
    await expect(bar(person)).toContainText('Version 2');
    await expect(bar(person)).toContainText('Everything is in the PSD');
  }
  await expect(toast(first)).toHaveCount(0);

  // It is still the same after opening it again.
  await first.page.reload();
  await first.isReady();
  await expect(bar(first)).toContainText('Everything is in the PSD');
  await expect(bar(first)).toContainText('Last saved by');
});

test('what the PSD cannot take is said while working and before saving', async ({
  first,
  folder,
}) => {
  await start(first, folder);
  const { page } = first;
  // Pictures cannot be resized, which is said next to the fields.
  await first.layer('Dot').click();
  await expect(first.field('Width')).toBeDisabled();
  await expect(first.field('X position')).toBeEnabled();
  await expect(page.getByTestId('right-panel')).toContainText(
    'Only texts and smart objects can be resized',
  );
  await first.layer('Hello').click();
  await expect(first.field('Width')).toBeEnabled();
  await first.layer('Old').click();
  await expect(words(first)).toHaveJSProperty('readOnly', true);
  await expect(page.getByTestId('right-panel')).toContainText(
    'The server does not have the font Unknown-Bold.',
  );

  // An oval becomes a picture, so somebody has to agree.
  await first.draw('o', [20, 200], [60, 240]);
  await expect(bar(first)).toContainText('1 layer changed');
  await saveButton(first).click();
  await expect(dialog(first)).toContainText('Ellipse', LONG);
  await expect(dialog(first)).toContainText('Saved as a picture');
  await dialog(first).getByRole('button', { name: 'Cancel' }).click();
  expect(await versionsOf(first, folder)).toHaveLength(1);

  // A layer of the PSD that is taken out of the frame has no place there any more.
  await first.layer('Dot').click();
  await first.canvas.focus();
  await first.press('ControlOrMeta+x');
  await expect(first.layer('Dot')).toHaveCount(0);
  await first.press('Escape');
  await first.click([700, 500]);
  await first.press('ControlOrMeta+v');
  await expect(first.layer('Dot')).toBeVisible();
  await expect(bar(first)).toContainText('1 layer outside of the frame is not part of the PSD');
  await first.canvas.focus();
  await first.press('ControlOrMeta+z');
  await first.press('ControlOrMeta+z');
  await expect(bar(first)).not.toContainText('outside of the frame');
  await expect(first.layer('Dot')).toBeVisible();
  await saveButton(first).click();
  await expect(dialog(first)).toContainText('Saved as a picture', LONG);
  await dialog(first).getByRole('button', { name: 'Save to PSD' }).click();
  await expect(toast(first).last()).toContainText('Saved to the PSD as version 2.', LONG);
  const [current] = await versionsOf(first, folder);
  expect((await layersOf(first, folder, current!)).size).toBe(7);
});

test('a newer version of the PSD comes by itself, or somebody chooses', async ({
  first,
  second,
  folder,
}) => {
  await start(first, folder);
  await saveElsewhere(second, folder, poster([], 200));
  await expect(bar(first)).toContainText('Version 2', LONG);
  await first.layer('Dot').click();
  await expect(first.field('X position')).toHaveValue('200');

  // The changes here are not lost when the newer one is taken.
  await moveDot(first, 60);
  await saveElsewhere(second, folder, poster([], 250));
  await expect(bar(first)).toContainText(/Version 3 by .+ is newer/, LONG);
  await saveButton(first).click();
  await expect(dialog(first)).toContainText('The PSD has a newer version');
  await dialog(first)
    .getByRole('button', { name: /^Take version 3/ })
    .click();
  await expect(toast(first).last()).toContainText('Your changes are in a file of their own.', LONG);
  await expect(first.field('X position')).toHaveValue('250');
  await expect(bar(first)).toContainText('Everything is in the PSD');

  // Saved beside it, theirs stays the current one and nothing is overwritten.
  await moveDot(first, 80);
  await saveElsewhere(second, folder, poster([], 300));
  await expect(bar(first)).toContainText(/Version 4 by .+ is newer/, LONG);
  await bar(first).getByRole('button', { name: 'Choose…' }).click();
  await dialog(first)
    .getByRole('button', { name: /^Save beside it/ })
    .click();
  await expect(toast(first).last()).toContainText(
    'Saved as version 5, beside the newer one.',
    LONG,
  );
  await expect(bar(first)).toContainText('Version 4', LONG);
  await expect(first.field('X position')).toHaveValue('300');
  const [mine, theirs] = await versionsOf(first, folder);
  expect(mine).toMatchObject({ number: 5, isConflict: true, isCurrent: false, source: 'design' });
  expect(theirs).toMatchObject({ number: 4, isCurrent: true });
  expect((await layersOf(first, folder, mine!)).get(2)!.box.left).toBe(80);
});

test('somebody with the role Dev can change the design, but not save it', async ({
  first,
  visit,
  folder,
}) => {
  const url = await start(first, folder);
  const dev = await visit({ signInAs: 4 });
  await dev.open(url);
  await unfold(dev);
  await expect(saveButton(dev)).toBeDisabled();
  await moveDot(dev, 70);
  await setWords(dev, 'Hello', 'Hi');
  await expect(saveButton(dev)).toBeDisabled();
  await dev.canvas.focus();
  await dev.press('ControlOrMeta+s');
  await expect(toast(dev).last()).toContainText(
    'Your role can change this design, but not save it',
  );
  await expect(bar(first)).toContainText('2 layers changed');
  await saveButton(first).click();
  await expect(toast(first).last()).toContainText('Saved to the PSD as version 2.', LONG);
});

test('a rearranged PSD opens as a copy, and the menu makes copies too', async ({
  first,
  folder,
}) => {
  const url = await start(first, folder);
  await openFolder(first, folder);
  await card(first, 'Poster.psd').click({ button: 'right' });
  await first.page.getByRole('menuitem', { name: 'Copy to a new design file' }).click();
  await expect(first.page).toHaveURL(/\/editor\//, LONG);
  await first.isReady();
  expect(first.page.url()).not.toBe(url);
  await expect(bar(first)).toHaveCount(0);
});

test('the file on the computer gets what is saved from the design', async ({
  first,
  folder,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can link files');
  const disk = await Disk.of(first);
  const file = poster();
  await disk.save('Mine/Poster.psd', file.buffer);
  await openFolder(first, folder);
  await disk.pick('Mine/Poster.psd');
  await first.page.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(card(first, 'Poster.psd').locator('.sync-chip')).toHaveText('Synced');
  await openDesign(first, folder);
  await unfold(first);
  await setWords(first, 'Hello', 'Từ web');
  await saveButton(first).click();
  await expect(toast(first).first()).toContainText('Saved to the PSD as version 2.', LONG);
  const [current] = await versionsOf(first, folder);
  await expect.poll(() => disk.hash('Mine/Poster.psd'), { timeout: 30_000 }).toBe(current!.hash);
});
