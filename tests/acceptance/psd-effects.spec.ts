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
import { pasted } from './clipboard.js';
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
/** Of the skeletons that are made for tests. */
const ORANGE: Rgba = [240, 120, 0, 255];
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
const shows = (person: Person, x: number, y: number, color: Rgba) =>
  expect.poll(async () => near(await colorAt(person, x, y), color)).toBe(true);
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
  await button(person, 'Choose from a list').click();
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

const effectSwitch = ({ page }: Person) =>
  page
    .getByRole('toolbar', { name: 'Tools' })
    .getByRole('button', { name: 'Effects', exact: true });
const switchTo = async (person: Person, isOn: boolean) => {
  await effectSwitch(person).click();
  await expect(effectSwitch(person)).toHaveAttribute('aria-pressed', String(isOn));
};
/** How often the page draws within half a second. */
const drawings = ({ page }: Person) =>
  page.evaluate(async () => {
    const original = window.requestAnimationFrame;
    let count = 0;
    window.requestAnimationFrame = (callback) => {
      count += 1;
      return original.call(window, callback);
    };
    await new Promise((resolve) => setTimeout(resolve, 500));
    window.requestAnimationFrame = original;
    return count;
  });

test('switched off, every effect shows how it starts, and switched on it starts again', async ({
  artist,
  dev,
  folder,
}) => {
  const id = await openInViewer(artist, folder, psd('a.psd', [box('Back', 0, 0, 400, 300, WHITE)]));
  await expect(effectSwitch(artist)).toHaveCount(0);
  await showEffects(artist);
  const pictures = [LIME, VIOLET, RED].map((color, index) =>
    file(
      `wide_${index + 1}.png`,
      makePng(80, 60, () => color),
    ),
  );
  await add(artist, [file('glow.webp', makeWebp(blinking(RED, LIME, 700)))]);
  await add(artist, pictures);
  await add(artist, spineFiles({ version: '3.8.99' }));
  await add(artist, spineFiles({ version: '4.2.40' }));
  const { request } = artist.page.context();
  const path = `/api/psds/${id}/effects`;
  const all = (await (await request.get(path)).json()).effects as { id: string }[];
  const change = async (index: number, look: object) =>
    expect((await request.patch(`${path}/${all[index]!.id}`, { data: { look } })).ok()).toBe(true);
  await change(0, { x: 60, y: 60 });
  await change(1, { x: 200, y: 60, fps: 1 });
  await change(2, { x: 60, y: 200, animation: 'slide' });
  await change(3, { x: 260, y: 200, animation: 'slide' });
  /** A place in each effect, what it shows first, and what is there later. */
  const PLACES = [
    ...([
      [60, 60, RED, LIME],
      [200, 60, LIME, VIOLET],
    ] as const),
    ...([
      [80, 220, ORANGE, WHITE],
      [280, 220, ORANGE, WHITE],
    ] as const),
  ];
  const showsStart = async (person: Person) => {
    for (const [x, y, first] of PLACES) await shows(person, x, y, first);
  };

  await goTo(dev, `/psd/${id}`);
  await layersAreDrawn(dev);
  for (const person of [artist, dev]) {
    await expect(effectSwitch(person)).toHaveAttribute('aria-pressed', 'true');
    for (const [x, y, , later] of PLACES) await colorsAt(person, x, y, [later]);
    expect(await drawings(person)).toBeGreaterThan(5);
    await switchTo(person, false);
    await showsStart(person);
    for (const [x, y, first] of PLACES) await stays(person, x, y, first);
    expect(await drawings(person)).toBeLessThan(3);
    await expect(button(person, 'Start effects again')).toBeDisabled();
  }

  // A delay hides nothing while effects are off, and another animation shows its own start.
  await change(0, { delay: 2 });
  await change(2, { animation: 'spin' });
  await expect.poll(async () => (await drawings(dev)) < 3).toBe(true);
  await showsStart(dev);
  await switchTo(dev, true);
  await shows(dev, 60, 60, WHITE);
  await colorsAt(dev, 60, 60, [RED, LIME]);
  // Only this person has switched them on.
  await expect(effectSwitch(artist)).toHaveAttribute('aria-pressed', 'false');
  await stays(artist, 200, 60, LIME);

  await change(0, { delay: 0 });
  await artist.canvas.focus();
  await artist.press('p');
  await expect(effectSwitch(artist)).toHaveAttribute('aria-pressed', 'true');
  // From the beginning, and not from where it was switched off.
  await colorsAt(artist, 200, 60, [LIME, VIOLET, RED, LIME]);
  await button(artist, 'Start effects again').click();
  await colorsAt(artist, 200, 60, [LIME, VIOLET]);
});

test('effects start switched off for people who prefer less movement', async ({
  first,
  second,
  folder,
}) => {
  const id = await openInViewer(first, folder, poster());
  await showEffects(first);
  await add(first, [file('glow.webp', makeWebp(blinking()))]);
  await second.page.emulateMedia({ reducedMotion: 'reduce' });
  await goTo(second, `/psd/${id}`);
  await layersAreDrawn(second);
  await expect(effectSwitch(second)).toHaveAttribute('aria-pressed', 'false');
  await shows(second, 210, 150, RED);
  await stays(second, 210, 150, RED);
  // Selecting and moving around goes on as usual.
  await clickAt(second, 250, 190);
  expect(await second.selected()).toEqual(['Card']);
  await switchTo(second, true);
  await colorsAt(second, 210, 150, [LIME, RED]);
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
    ...['fire/fire.unitypackage', 'fire/shown.gif', 'glow/glow.webp', 'placement.txt'],
  ]);
  expect(sha256(files.get('glow/glow.webp')!)).toBe(sha256(picture));
  expect(sha256(files.get('fire/fire.unitypackage')!)).toBe(sha256(kept));
  const placement = files.get('placement.txt')!.toString().split('\n');
  for (const line of [
    ...['  Name: a.psd', '  Width: 400', '  Height: 300', 'Effect: glow', 'Effect: fire'],
    ...['  Position: x 200, y 150', '  Layer below: "Card"', '  Kind: file'],
  ])
    expect(placement).toContain(line);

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

  // Somebody who takes the number along sees what others make of it, and does not put it back.
  // The drag before selected the layer under the effect.
  await effect(dev, 'glow').click();
  const position = dev.field('X position');
  await position.focus();
  await expect(position).toHaveValue('200');
  await effect(artist, 'glow').click();
  await artist.field('X position').fill('95');
  await artist.press('Enter');
  await expect(position).toHaveValue('95');
  await dev.press('Tab');
  await expect(position).toHaveValue('95');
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
    for (const person of [first, second]) {
      await switchTo(person, false);
      // The middle of the skeleton is in the middle of the file, and its corner is white.
      await expect.poll(async () => near(await colorAt(person, 180, 130), WHITE)).toBe(true);
      await expect.poll(async () => near(await colorAt(person, 220, 170), ORANGE)).toBe(true);
      await stays(person, 220, 170, ORANGE);
      // Half transparent on the blue card. Colors that are read the wrong way are darker or brighter.
      expect(near(await colorAt(person, 220, 180), [140, 105, 115], 5)).toBe(true);
    }

    await button(first, /^Animation: spin$/).click();
    await page.getByRole('menuitemcheckbox', { name: 'slide' }).click();
    await switchTo(first, true);
    // It slides away from here and comes back.
    await colorsAt(first, 226, 170, [ORANGE, BLUE, ORANGE]);
    await switchTo(first, false);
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
    const isJson = made.version === '4.2.40';
    const names = [isJson ? 'sample.json' : 'sample.skel', 'sample.atlas', 'sample.png'];
    files.forEach(({ buffer }, index) =>
      expect(sha256(packed.get(`sample/${names[index]}`)!), names[index]).toBe(sha256(buffer)),
    );
    const placement = packed.get('placement.txt')!.toString().split('\n');
    for (const line of [
      ...['  Kind: spine', `  Spine version: ${made.version}`, '  Animation: slide'],
      ...['  Skin: small', '  Layer below: "Back"', '  Pivot: x 32, y 32'],
      '  Original size: width 64, height 64',
    ])
      expect(placement).toContain(line);
    await expect(page.getByText('Spine only gave JSON for “sample”')).toHaveCount(isJson ? 1 : 0);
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

/** A page with a group. The hole is as large as the page and only has pixels at its edge. */
const scene = () =>
  psd('a.psd', [
    box('Back', 0, 0, 400, 300, WHITE),
    {
      name: 'Popup',
      children: [box('Panel', 140, 80, 120, 140, VIOLET), box('Card', 180, 100, 100, 100, BLUE)],
    },
    box('Far', 10, 10, 30, 30, LIME),
    box('Hole', 0, 0, 400, 300, (x, y) => (x < 5 || y < 5 ? RED : [0, 0, 0, 0])),
  ]);
const row = ({ page }: Person, name: string) =>
  page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name, exact: true });
const GLOW = 'glow, effect';
const addGlow = (person: Person) => add(person, [file('glow.webp', makeWebp(blinking(RED, RED)))]);
/** Drags with the mouse. `at` is the height within the row, from 0 to 1. */
const dragRow = async (person: Person, name: string, target: string, at: number) =>
  row(person, name).dragTo(row(person, target), { targetPosition: { x: 60, y: 32 * at } });

test('an effect is a row between the layers and can be dragged there', async ({
  first,
  dev,
  folder,
}) => {
  const id = await openInViewer(first, folder, scene());
  await showEffects(first);
  await addGlow(first);
  await goTo(dev, `/psd/${id}`);
  await layersAreDrawn(dev);
  await row(first, 'Popup').locator('.layer__twisty').click();
  await expect
    .poll(() => first.outline())
    .toEqual([...[GLOW, 'Hole', 'Far', 'Popup', '-Card', '-Panel', 'Back']]);

  // Between two layers of a group, then out of it, then to its front from the middle of its row.
  await dragRow(first, GLOW, 'Card', 0.85);
  await expect
    .poll(() => first.outline())
    .toEqual([...['Hole', 'Far', 'Popup', '-Card', `-${GLOW}`, '-Panel', 'Back']]);
  for (const person of [first, dev]) {
    await shows(person, 210, 150, BLUE);
    await shows(person, 170, 150, RED);
  }
  await dragRow(first, GLOW, 'Back', 0.15);
  await expect
    .poll(() => first.outline())
    .toEqual([...['Hole', 'Far', 'Popup', '-Card', '-Panel', GLOW, 'Back']]);
  for (const person of [first, dev]) await shows(person, 170, 150, VIOLET);
  await dragRow(first, GLOW, 'Popup', 0.5);
  await expect
    .poll(() => first.outline())
    .toEqual([...['Hole', 'Far', 'Popup', `-${GLOW}`, '-Card', '-Panel', 'Back']]);
  await shows(dev, 210, 150, RED);
  await first.press('ControlOrMeta+z');
  await shows(dev, 170, 150, VIOLET);
  await first.press('ControlOrMeta+Shift+z');
  await shows(dev, 210, 150, RED);

  // Both lists select the same, and layers can still be dragged.
  await row(first, 'Far').click();
  await expect(effect(first, 'glow')).toHaveAttribute('aria-selected', 'false');
  await row(first, GLOW).click();
  await expect(effect(first, 'glow')).toHaveAttribute('aria-selected', 'true');
  expect(await first.selected()).toEqual([GLOW]);
  // The effect stays directly above its layer.
  await dragRow(first, 'Far', GLOW, 0.5);
  await expect
    .poll(() => first.outline())
    .toEqual([...['Hole', 'Popup', '-Far', `-${GLOW}`, '-Card', '-Panel', 'Back']]);
  await expect(first.page.getByText('Arrangement changed')).toBeVisible();

  await row(dev, 'Popup').locator('.layer__twisty').click();
  await expect(row(dev, GLOW)).toBeVisible();
  await dragRow(dev, GLOW, 'Back', 0.85);
  await dev.page.waitForTimeout(300);
  expect(await dev.outline()).toEqual([
    ...['Hole', 'Far', 'Popup', `-${GLOW}`, '-Card', '-Panel', 'Back'],
  ]);
  await row(dev, GLOW).click({ button: 'right' });
  await expect(dev.page.getByRole('menuitem', { name: 'Export' })).toBeVisible();
  await expect(dev.page.getByRole('menuitem', { name: /^(Send|Bring)/ })).toHaveCount(0);
  await dev.page.getByRole('menuitem', { name: 'Copy name' }).click();
  await expect.poll(() => pasted(dev)).toBe('glow');
});

test('an effect goes one visible layer down or up, by menu and by keys', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, scene());
  await showEffects(first);
  await addGlow(first);
  const { page } = first;
  const pick = (name: string) => page.getByRole('menuitem', { name }).click();
  const outline = (...names: string[]) => expect.poll(() => first.outline()).toEqual(names);
  await page.mouse.click(...(await first.at(await place(first, 210, 150))), { button: 'right' });
  // The hole and the layer far away have nothing to see here.
  await pick('Send below the layer under it');
  await outline('Hole', 'Far', 'Popup', '-Card', `-${GLOW}`, '-Panel', 'Back');
  await shows(first, 210, 150, BLUE);
  await row(first, GLOW).click({ button: 'right' });
  await pick('Send below the layer under it');
  await outline('Hole', 'Far', 'Popup', '-Card', '-Panel', `-${GLOW}`, 'Back');
  await effect(first, 'glow').click({ button: 'right' });
  await pick('Bring above the layer over it');
  await outline('Hole', 'Far', 'Popup', '-Card', `-${GLOW}`, '-Panel', 'Back');

  await first.canvas.focus();
  await first.press('ControlOrMeta+BracketLeft');
  await first.press('ControlOrMeta+BracketLeft');
  await outline('Hole', 'Far', 'Popup', '-Card', '-Panel', 'Back', GLOW);
  await first.press('ControlOrMeta+BracketLeft');
  await expect(page.getByText('There is no other layer under this effect.')).toBeVisible();
  await first.press('ControlOrMeta+BracketRight');
  await outline('Hole', 'Far', 'Popup', '-Card', '-Panel', GLOW, 'Back');
  await first.press('BracketRight');
  await outline(GLOW, 'Hole', 'Far', 'Popup', '-Card', '-Panel', 'Back');
  await shows(first, 210, 150, RED);
  await first.press('BracketLeft');
  await outline('Hole', 'Far', 'Popup', '-Card', '-Panel', 'Back', GLOW);
  await first.press('ControlOrMeta+z');
  await outline(GLOW, 'Hole', 'Far', 'Popup', '-Card', '-Panel', 'Back');
  await first.press('ControlOrMeta+z');
  await outline('Hole', 'Far', 'Popup', '-Card', '-Panel', GLOW, 'Back');
});

test('the layer for an effect is chosen on the picture or in a list with pictures', async ({
  first,
  folder,
}) => {
  await openInViewer(first, folder, scene());
  await showEffects(first);
  await addGlow(first);
  const { page } = first;
  const start = async (name: string) => {
    await button(first, /^Lies:/).click();
    await page.getByRole('menuitem', { name }).click();
  };
  await start('Below a layer…');
  await page.mouse.move(...(await first.at(await place(first, 200, 190))));
  await expect(page.locator('.layer-tag')).toHaveText('Card');
  await page.mouse.move(...(await first.at(await place(first, 150, 190))));
  await expect(page.locator('.layer-tag')).toHaveText('Panel');
  await clickAt(first, 150, 190);
  await expect(button(first, 'Lies: Below Panel')).toBeVisible();
  await expect(page.locator('.layer-tag')).toHaveCount(0);
  await shows(first, 170, 150, VIOLET);

  await start('Above a layer…');
  await first.canvas.focus();
  await first.press('Escape');
  await expect(button(first, 'Choose from a list')).toHaveCount(0);
  await expect(effect(first, 'glow')).toHaveAttribute('aria-selected', 'true');

  await start('Above a layer…');
  await button(first, 'Choose from a list').click();
  const picker = page.getByRole('dialog', { name: 'Lay above' });
  const names = (group: string) =>
    picker
      .getByRole('group', { name: group })
      .getByRole('option')
      .evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')));
  await expect.poll(() => names('Where the effect is')).toEqual(['Card', 'Panel', 'Back']);
  expect(await names('Other layers')).toEqual(['Hole', 'Far', 'Popup']);
  await expect(picker.getByRole('option', { name: 'Card' }).locator('img')).toBeVisible();
  await picker.getByRole('option', { name: 'Card' }).click();
  await expect(button(first, 'Lies: Above Card')).toBeVisible();
  await shows(first, 210, 150, RED);
});
