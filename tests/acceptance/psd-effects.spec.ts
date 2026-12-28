import type { Locator } from '@playwright/test';
import {
  makeApng,
  makeGif,
  makePng,
  makeSpine,
  makeWebp,
  type MadeAnimation,
  type MadeSpine,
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
const spineFiles = (made: MadeSpine, rename = (name: string) => name): UploadedFile[] => {
  const { skeleton, atlas, pages } = makeSpine(made);
  return [skeleton, atlas, ...pages].map(({ name, content }) => file(rename(name), content));
};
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

test('soft effects have the right colors from their first round on', async ({ first, folder }) => {
  await openInViewer(first, folder, poster());
  await showEffects(first);
  const [GLOW, SPARK]: Rgba[] = [
    [240, 120, 0, 128],
    [0, 60, 200, 64],
  ];
  // The second frame only changes a part of the first one. It stays until the test is over.
  const soft: MadeAnimation = {
    ...{ width: 80, height: 60 },
    frames: [
      { width: 80, height: 60, color: GLOW, duration: 100 },
      { x: 20, y: 10, width: 40, height: 40, color: SPARK, duration: 60_000, isBlended: false },
    ],
  };
  const over = ([red, green, blue, alpha]: Rgba, below: Rgba, isAdditive: boolean): Rgba => {
    const share = alpha / 255;
    const mix = (color: number, at: number) =>
      Math.min(255, color * share + below[at]! * (isAdditive ? 1 : 1 - share));
    return [mix(red, 0), mix(green, 1), mix(blue, 2), 255];
  };
  const isRight = async (isAdditive: boolean) => {
    // On the white page and on the blue card, next to the changed part and within it.
    for (const [x, y, color, below] of [
      ...([
        [170, 150, GLOW, WHITE],
        [230, 150, GLOW, BLUE],
      ] as const),
      ...([[200, 150, SPARK, BLUE]] as const),
    ])
      await expect
        .poll(async () => near(await colorAt(first, x, y), over(color, below, isAdditive), 4))
        .toBe(true);
  };
  for (const [name, make] of [
    ['soft.webp', makeWebp],
    ['soft.png', makeApng],
  ] as const) {
    await add(first, [file(name, make(soft))]);
    await isRight(false);
    await button(first, 'Blending: Normal').click();
    await first.page.getByRole('menuitemcheckbox', { name: 'Additive' }).click();
    await isRight(true);
    await first.canvas.focus();
    await first.press('Delete');
    await expect(effects(first)).toHaveCount(0);
  }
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

const ORANGE: Rgba = [240, 120, 0, 255];
const SKELETONS = {
  'Spine 3.8, binary, from Unity': {
    made: { version: '3.8.99', isBinary: true },
    // Unity needs other endings.
    rename: (name: string) => name.replace('.skel', '.skel.bytes').replace('.atlas', '.atlas.txt'),
  },
  'Spine 4.2, JSON, premultiplied': {
    made: { version: '4.2.40', isPremultiplied: true },
    rename: (name: string) => name,
  },
};
for (const [title, { made, rename }] of Object.entries(SKELETONS))
  test(`a skeleton plays between the layers: ${title}`, async ({ first, second, folder }) => {
    const { page } = first;
    const runtimes: string[] = [];
    page.on('request', (request) => {
      const [name] = /runtime-\d+/.exec(request.url()) ?? [];
      if (name) runtimes.push(name);
    });
    const id = await openInViewer(first, folder, poster());
    await goTo(second, `/psd/${id}`);
    await layersAreDrawn(second);
    await showEffects(first);
    expect(runtimes).toEqual([]);
    const files = spineFiles(made, rename);
    await add(first, files);
    expect(new Set(runtimes)).toEqual(
      new Set([made.version === '3.8.99' ? 'runtime-38' : 'runtime-42']),
    );
    await button(first, 'Pause effects').click();
    await button(second, 'Pause effects').click();
    for (const person of [first, second]) {
      await button(person, 'Start effects again').click();
      // The middle of the skeleton is in the middle of the file, and its corner is white.
      await expect.poll(async () => near(await colorAt(person, 180, 130), WHITE)).toBe(true);
      await expect.poll(async () => near(await colorAt(person, 220, 170), ORANGE)).toBe(true);
      await stays(person, 220, 170, ORANGE);
      // Half transparent on the blue card. Colors that are read the wrong way are darker or brighter.
      expect(near(await colorAt(person, 220, 180), [140, 105, 115], 5)).toBe(true);
    }

    await button(first, /^Animation: spin$/).click();
    await page.getByRole('menuitemcheckbox', { name: 'slide' }).click();
    await button(first, 'Play effects').click();
    // It slides away from here and comes back.
    await colorsAt(first, 226, 170, [ORANGE, BLUE, ORANGE]);
    await button(first, 'Pause effects').click();
    await button(first, 'Start effects again').click();
    await button(first, /^Skin: default$/).click();
    await page.getByRole('menuitemcheckbox', { name: 'small' }).click();
    await expect.poll(async () => near(await colorAt(second, 220, 170), BLUE)).toBe(true);
    await layBelow(first, 'Card');
    await expect.poll(async () => near(await colorAt(second, 210, 155), BLUE)).toBe(true);

    await first.page.reload();
    await layersAreDrawn(first);
    await showEffects(first);
    await effect(first, 'sample').click();
    await expect(button(first, 'Animation: slide')).toBeVisible();
    await expect(button(first, 'Skin: small')).toBeVisible();
    const { bytes } = await downloaded(first, () => button(first, 'Export sample').click());
    const packed = unzip(bytes);
    for (const { name, buffer } of files)
      expect(sha256(packed.get(`sample/${name}`)!), name).toBe(sha256(buffer));
    const { effects: described } = JSON.parse(packed.get('effects.json')!.toString());
    expect(described).toMatchObject([
      {
        ...{ kind: 'spine', spineVersion: made.version, animation: 'slide', skin: 'small' },
        ...{
          layerBelow: ['Back'],
          pivot: { x: 32, y: 32 },
          originalSize: { width: 64, height: 64 },
        },
      },
    ]);
  });

test('a skeleton that cannot be played is explained', async ({ first, folder }) => {
  await openInViewer(first, folder, poster());
  await showEffects(first);
  const reasonFor = async (files: UploadedFile[]) => {
    const dialog = await choose(first, files);
    const reason = await dialog.getByRole('alert').innerText();
    await expect(button({ page: dialog }, 'Add 0 effects')).toBeDisabled();
    await button({ page: dialog }, 'Cancel').click();
    return reason;
  };
  const files = spineFiles({ pages: 2 });
  expect(await reasonFor(files.slice(0, 3))).toContain('needs the picture sample2.png');
  expect(await reasonFor(spineFiles({ version: '4.1.24' }))).toContain(
    'Spine 4.1.24. Only 3.8 and 4.2',
  );
  const [skeleton, ...others] = spineFiles({ isBinary: true });
  const cut = { ...skeleton!, buffer: skeleton!.buffer.subarray(0, 60) };
  expect(await reasonFor([cut, ...others])).toContain('cannot be read');
});
