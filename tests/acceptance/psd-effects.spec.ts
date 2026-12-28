import type { Locator } from '@playwright/test';
import {
  makeApng,
  makeGif,
  makePng,
  makeWebp,
  type MadeAnimation,
} from '../../packages/engine/effects/src/samples.js';
import type { Person } from './app.js';
import {
  BLUE,
  box,
  card,
  clickAt,
  colorAt,
  downloaded,
  expect,
  goTo,
  layersAreDrawn,
  near,
  openFolder,
  openInViewer,
  place,
  psd,
  sha256,
  unzip,
  WHITE,
  type UploadedFile,
} from './psd.js';
import { save, test } from './psd-comments.js';

type Rgba = readonly [number, number, number, number];
const RED: Rgba = [230, 40, 40, 255];
const LIME: Rgba = [40, 200, 90, 255];
const VIOLET: Rgba = [140, 50, 200, 255];
/** 80 × 60 pixels in two colors. */
const blinking = (first = RED, second = LIME, duration = 200): MadeAnimation => ({
  ...{ width: 80, height: 60 },
  frames: [first, second].map((color) => ({ width: 80, height: 60, color, duration })),
});
/** A card in the middle of a white page. */
const poster = (name = 'a.psd', cardName = 'Card') =>
  psd(name, [box('Back', 0, 0, 400, 300, WHITE), box(cardName, 180, 100, 100, 100, BLUE)]);

const file = (name: string, buffer: Buffer): UploadedFile => ({ name, buffer });
const effects = ({ page }: Person) =>
  page.getByRole('listbox', { name: 'Effects' }).getByRole('option');
const effect = (person: Person, name: string) =>
  person.page.getByRole('option', { name, exact: true });
const button = ({ page }: Person | { page: Locator }, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const showEffects = ({ page }: Person) => page.getByRole('tab', { name: /^Effects/ }).click();

/** Picks files, and leaves the dialog open that says what is in them. */
async function choose({ page }: Person, files: UploadedFile[]): Promise<Locator> {
  await page
    .getByLabel('Effect files')
    .setInputFiles(files.map((one) => ({ ...one, mimeType: 'application/octet-stream' })));
  return page.getByRole('dialog', { name: 'Add effects' });
}
async function add(person: Person, files: UploadedFile[], count = 1): Promise<void> {
  const before = await effects(person).count();
  await (await choose(person, files)).getByRole('button', { name: /^Add \d/ }).click();
  await expect(effects(person)).toHaveCount(before + count);
  await expect(person.page.getByRole('dialog')).toHaveCount(0);
}
/** The colors that a pixel of the document has, one after the other. */
async function colorsAt(person: Person, x: number, y: number, wanted: readonly Rgba[]) {
  for (const color of wanted)
    await expect
      .poll(async () => near(await colorAt(person, x, y), color), { intervals: [60] })
      .toBe(true);
}
async function stays(person: Person, x: number, y: number, color: Rgba): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    expect(near(await colorAt(person, x, y), color)).toBe(true);
    await person.page.waitForTimeout(80);
  }
}
async function layBelow(person: Person, layer: string): Promise<void> {
  const { page } = person;
  await button(person, /^Lies:/).click();
  await page.getByRole('menuitem', { name: 'Below a layer…' }).click();
  const picker = page.getByRole('dialog', { name: 'Lay below' });
  await picker.getByRole('searchbox').fill(layer);
  await picker.getByRole('option', { name: layer, exact: true }).click();
}

test('effects play between the layers, for everybody and after a reload', async ({
  first,
  second,
  folder,
}) => {
  const id = await openInViewer(first, folder, poster());
  await goTo(second, `/psd/${id}`);
  await layersAreDrawn(second);
  await showEffects(first);
  await add(first, [file('glow.webp', makeWebp(blinking()))]);

  // It lies on the card, in the middle of the file.
  for (const person of [first, second]) await colorsAt(person, 210, 150, [RED, LIME, RED]);
  await layBelow(first, 'Card');
  for (const person of [first, second]) {
    await expect.poll(async () => near(await colorAt(person, 210, 150), BLUE)).toBe(true);
    await stays(person, 210, 150, BLUE);
    await colorsAt(person, 170, 150, [RED, LIME]);
  }
  // Every other kind of picture lies on top.
  for (const [name, make] of [
    ['spark.gif', makeGif],
    ['fire.png', makeApng],
  ] as const) {
    await add(first, [file(name, make(blinking(VIOLET, RED)))]);
    await colorsAt(second, 210, 150, [VIOLET, RED]);
  }
  const pictures = [LIME, VIOLET, RED].map((color, index) =>
    file(
      `wide_${index + 1}.png`,
      makePng(80, 60, () => color),
    ),
  );
  await add(first, pictures);
  await colorsAt(second, 210, 150, [LIME, VIOLET, RED, LIME]);
  await expect(first.page.getByRole('tab', { name: 'Effects, 4' })).toBeVisible();

  await first.page.reload();
  await layersAreDrawn(first);
  await colorsAt(first, 210, 150, [LIME, VIOLET, RED]);
  await colorsAt(first, 170, 150, [LIME, VIOLET, RED]);
  await openFolder(second, folder);
  await expect(card(second, 'a.psd')).toContainText('4 effects');
});

test('effects can be moved, turned, copied and deleted, and all of it taken back', async ({
  first,
  folder,
}) => {
  const { page } = first;
  await openInViewer(first, folder, poster());
  await showEffects(first);
  await add(first, [file('glow.webp', makeWebp(blinking(RED, RED)))]);
  const at = async () => [
    await first.field('X position').inputValue(),
    await first.field('Y position').inputValue(),
  ];
  await expect.poll(at).toEqual(['200', '150']);
  await first.drag(await place(first, 200, 150), await place(first, 100, 60));
  await expect.poll(at).toEqual(['100', '60']);
  await colorsAt(first, 100, 60, [RED]);
  await first.press('Shift+ArrowRight');
  await first.press('ArrowDown');
  await expect.poll(at).toEqual(['110', '61']);
  await first.press('ControlOrMeta+z');
  await first.press('ControlOrMeta+z');
  await expect.poll(at).toEqual(['200', '150']);
  await first.press('ControlOrMeta+Shift+z');
  await expect.poll(at).toEqual(['100', '60']);

  await first.fill('Rotation', '90');
  await colorsAt(first, 100, 25, [RED]);
  const [x, y] = await place(first, 130, 100);
  const corner = page.getByRole('button', { name: 'Resize from corner 1', exact: true });
  const { x: left, y: top } = (await corner.boundingBox())!;
  const canvas = (await first.canvas.boundingBox())!;
  await page.mouse.move(left + 4, top + 4);
  await page.mouse.down();
  // Twice as far away from the middle.
  await page.mouse.move(canvas.x + x + 30, canvas.y + y + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => first.field('Scale').inputValue()).toMatch(/^(19\d|20\d)/);

  await first.canvas.focus();
  await first.press('ControlOrMeta+d');
  await expect(effects(first)).toHaveCount(2);
  await first.press('Delete');
  await expect(effects(first)).toHaveCount(1);
  await first.press('ControlOrMeta+z');
  await expect(effects(first)).toHaveCount(2);

  // Layers and effects are taken back in the order in which they were changed.
  await first.press('Escape');
  await clickAt(first, 270, 190);
  expect(await first.selected()).toEqual(['Card']);
  await first.press('ArrowRight');
  await expect(page.getByText('Arrangement changed')).toBeVisible();
  await first.press('ControlOrMeta+z');
  await expect(page.getByText('Arrangement changed')).toHaveCount(0);
  await expect(effects(first)).toHaveCount(2);
});

test('playing can be stopped, and starts stopped for people who prefer less movement', async ({
  first,
  second,
  folder,
}) => {
  const id = await openInViewer(first, folder, poster());
  await showEffects(first);
  await add(first, [file('glow.webp', makeWebp(blinking()))]);
  await colorsAt(first, 210, 150, [RED, LIME]);
  await button(first, 'Pause effects').click();
  await button(first, 'Start effects again').click();
  await expect.poll(async () => near(await colorAt(first, 210, 150), RED)).toBe(true);
  await stays(first, 210, 150, RED);
  await button(first, 'Play effects').click();
  await colorsAt(first, 210, 150, [LIME, RED]);

  await second.page.emulateMedia({ reducedMotion: 'reduce' });
  await goTo(second, `/psd/${id}`);
  await layersAreDrawn(second);
  await expect(button(second, 'Play effects')).toBeVisible();
  await expect.poll(async () => near(await colorAt(second, 210, 150), RED)).toBe(true);
  await stays(second, 210, 150, RED);
  // Selecting and moving around goes on as usual.
  await clickAt(second, 250, 190);
  expect(await second.selected()).toEqual(['Card']);
});

test('a developer sees and exports effects, but cannot change them', async ({
  artist,
  dev,
  folder,
}) => {
  const id = await openInViewer(artist, folder, poster());
  await showEffects(artist);
  const picture = makeWebp(blinking());
  const kept = Buffer.from('anything a game engine reads');
  await add(artist, [file('glow.webp', picture)]);
  await add(artist, [file('fire.unitypackage', kept), file('shown.gif', makeGif(blinking()))]);

  await goTo(dev, `/psd/${id}`);
  await layersAreDrawn(dev);
  await showEffects(dev);
  await expect(effects(dev)).toHaveCount(2);
  await expect(button(dev, 'Add effects')).toHaveCount(0);
  const all = await downloaded(dev, () => button(dev, 'Export all effects').click());
  expect(all.name).toBe('a effects.zip');
  const files = unzip(all.bytes);
  expect([...files.keys()].sort()).toEqual([
    ...['effects.json', 'fire/fire.unitypackage', 'fire/shown.gif', 'glow/glow.webp'],
  ]);
  expect(sha256(files.get('glow/glow.webp')!)).toBe(sha256(picture));
  expect(sha256(files.get('fire/fire.unitypackage')!)).toBe(sha256(kept));
  const { document, effects: described } = JSON.parse(files.get('effects.json')!.toString());
  expect(document).toEqual({ name: 'a.psd', width: 400, height: 300 });
  expect(described).toMatchObject([
    { name: 'glow', position: { x: 200, y: 150 }, layerBelow: ['Card'], drawingOrder: 1 },
    { name: 'fire', kind: 'file', drawingOrder: 2 },
  ]);

  await effect(dev, 'glow').click();
  await expect(dev.field('X position')).toBeDisabled();
  await dev.drag(await place(dev, 200, 150), await place(dev, 100, 60));
  await dev.press('Delete');
  await expect(effects(dev)).toHaveCount(2);
  const { request } = dev.page.context();
  const [one] = (await (await request.get(`/api/psds/${id}/effects`)).json()).effects;
  expect(one.look).toMatchObject({ x: 200, y: 150 });
  const refused = await request.patch(`/api/psds/${id}/effects/${one.id}`, { data: { name: 'x' } });
  expect(refused.status()).toBe(403);
});

test('effects stay when the PSD gets a new version, and say when their layer is gone', async ({
  first,
  folder,
}) => {
  const id = await openInViewer(first, folder, poster());
  await showEffects(first);
  await add(first, [file('glow.webp', makeWebp(blinking()))]);
  await layBelow(first, 'Card');
  await expect.poll(async () => near(await colorAt(first, 210, 150), BLUE)).toBe(true);

  await save(first, id, poster('a.psd', 'Other'));
  const lost = effect(first, 'glow').getByRole('img', {
    name: /^Its layer is not in this version/,
  });
  await expect(lost).toBeVisible({ timeout: 20_000 });
  await layersAreDrawn(first);
  await colorsAt(first, 210, 150, [RED, LIME]);

  await save(
    first,
    id,
    psd('a.psd', [box('Back', 0, 0, 400, 300, WHITE), box('Card', 180, 100, 100, 100, VIOLET)]),
  );
  await expect(lost).toHaveCount(0, { timeout: 20_000 });
  await layersAreDrawn(first);
  await expect.poll(async () => near(await colorAt(first, 210, 150), VIOLET)).toBe(true);
});

test('files that make no effect are explained before anything is saved', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, poster());
  await showEffects(first);
  const dialog = await choose(first, [
    file(
      'one.png',
      makePng(8, 8, () => RED),
    ),
    file('fire.unitypackage', Buffer.from('anything')),
    file('glow.webp', makeWebp(blinking())),
    file('spark.gif', makeGif(blinking())),
  ]);
  const entry = (name: string) => dialog.getByRole('listitem', { name, exact: true });
  await expect(entry('one').getByRole('alert')).toContainText('is not animated');
  await expect(entry('fire').getByRole('alert')).toContainText('cannot be played here');
  await expect(button({ page: dialog }, 'Add 2 effects')).toBeEnabled();
  const chooser = first.page.waitForEvent('filechooser');
  await entry('fire').getByRole('button', { name: 'Choose preview…' }).click();
  await (
    await chooser
  ).setFiles({
    ...{ name: 'shown.webp', mimeType: 'image/webp', buffer: makeWebp(blinking()) },
  });
  await expect(entry('fire').getByRole('alert')).toHaveCount(0);
  await button({ page: dialog }, 'Add 3 effects').click();
  await expect(effects(first)).toHaveCount(3);
  // What could not be added is still explained.
  await expect(entry('one').getByRole('alert')).toBeVisible();
  await button({ page: dialog }, 'Close').last().click();
  await expect(dialog).toHaveCount(0);
});
