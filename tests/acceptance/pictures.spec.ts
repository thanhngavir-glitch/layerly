import { createHash, randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { expect, test, type Person } from './app.js';

const RED = [220, 40, 40];
const BLUE = [40, 60, 220];

/** Left half red, right half blue. */
function halves(width: number, height: number): Buffer {
  const image = new PNG({ width, height });
  for (let at = 0; at < width * height; at += 1)
    image.data.set([...(at % width < width / 2 ? RED : BLUE), 255], at * 4);
  return PNG.sync.write(image);
}
/** Red along the sides and transparent in the middle. */
function ring(width: number, height: number): Buffer {
  const image = new PNG({ width, height });
  for (let at = 0; at < width * height; at += 1) {
    const [x, y] = [at % width, Math.floor(at / width)];
    if (Math.min(x, y, width - 1 - x, height - 1 - y) < 20) image.data.set([...RED, 255], at * 4);
  }
  return PNG.sync.write(image);
}
const hero = (width = 200, height = 100) => ({
  name: 'hero.png',
  mimeType: 'image/png',
  buffer: halves(width, height),
});

async function chooseAfter(person: Person, open: () => Promise<unknown>, files: object | object[]) {
  const chooser = person.page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles(files as never);
}

/** Sends files the way the browser does when they are dropped or pasted. */
async function hand(person: Person, type: 'drop' | 'paste', file: ReturnType<typeof hero>, at?: [number, number]) {
  const [x, y] = await person.at(at ?? [0, 0]);
  await person.canvas.evaluate(
    (canvas, { type, name, mimeType, bytes, x, y }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], name, { type: mimeType }));
      const options = { bubbles: true, cancelable: true };
      if (type === 'drop')
        canvas.dispatchEvent(
          new DragEvent('drop', { ...options, dataTransfer: transfer, clientX: x, clientY: y }),
        );
      else {
        // Firefox does not accept files in the constructor of a clipboard event.
        const event = new Event('paste', options);
        Object.defineProperty(event, 'clipboardData', { value: transfer });
        canvas.dispatchEvent(event);
      }
    },
    { type, name: file.name, mimeType: file.mimeType, bytes: [...file.buffer], x, y },
  );
}
const near = (actual: number[], wanted: number[]) =>
  actual.every((value, index) => Math.abs(value - wanted[index]!) < 12);
const shows = (person: Person, point: [number, number], color: number[]) =>
  expect.poll(async () => near(await person.colorAt(point), color)).toBe(true);

test('places a picture with the shortcut, and the other person sees it, also after a reload', async ({
  first,
  second,
}) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.canvas.focus();
  await chooseAfter(first, () => first.press('ControlOrMeta+Shift+k'), hero());
  await expect(first.layer('hero')).toBeVisible();
  await expect(first.field('Width')).toHaveValue('200');
  await first.fill('X position', '100');
  await first.fill('Y position', '100');
  await first.press('Escape');
  for (const person of [first, second]) {
    await expect(person.layer('hero')).toBeVisible();
    await shows(person, [130, 150], RED);
    await shows(person, [270, 150], BLUE);
  }
  await expect(first.status).toHaveText('Saved');
  await second.page.reload();
  await second.isReady();
  await shows(second, [130, 150], RED);
  await shows(second, [270, 150], BLUE);
});

test('places pictures from the menus, by dropping and by pasting', async ({ first }) => {
  await first.createEmptyFile();
  await chooseAfter(
    first,
    async () => {
      await first.page.getByRole('button', { name: 'Shape tools' }).click();
      await first.page.getByRole('menu').getByText('Image…').click();
    },
    [hero(40, 40), { ...hero(40, 40), name: 'second.png' }],
  );
  await expect.poll(() => first.outline()).toEqual(['second', 'hero']);
  await first.press('ControlOrMeta+a');
  await first.press('Delete');
  await first.draw('f', [100, 100], [500, 400]);
  await hand(first, 'drop', hero(100, 60), [300, 200]);
  await expect.poll(() => first.outline()).toEqual(['Frame', '-hero']);
  await shows(first, [260, 200], RED);
  await hand(first, 'paste', { ...hero(50, 50), name: 'image.png' });
  await expect(first.layer('image')).toBeVisible();
  await first.press('ControlOrMeta+z');
  await expect(first.layer('image')).toHaveCount(0);
});

test('copied layers win over a picture that was pasted before', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('r', [100, 100], [200, 200]);
  await first.press('ControlOrMeta+c');
  await first.press('ControlOrMeta+v');
  await expect(first.layers).toHaveCount(2);
  await first.press('ControlOrMeta+v');
  await expect(first.layers).toHaveCount(3);
});

test('fits, crops and tiles a picture in the color picker', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('r', [100, 100], [300, 300]);
  await first.field('Fill color').click();
  const picker = first.page.getByRole('dialog', { name: 'Color picker' });
  await picker.getByRole('button', { name: 'Image', exact: true }).click();
  await chooseAfter(first, () => picker.getByText('Choose image…').click(), hero(200, 100));
  await shows(first, [120, 120], RED);
  const setMode = async (mode: string) => {
    await picker.getByRole('button', { name: /^Image mode/ }).click();
    await first.page.getByRole('menu').getByText(mode, { exact: true }).click();
  };
  await setMode('Fit');
  await expect.poll(async () => near(await first.colorAt([120, 120]), RED)).toBe(false);
  await shows(first, [120, 200], RED);
  await setMode('Tile');
  await picker.getByLabel('Tile size').fill('25');
  await picker.getByLabel('Tile size').press('Enter');
  await shows(first, [110, 280], RED);
  await shows(first, [140, 280], BLUE);
  await setMode('Crop');
  await shows(first, [110, 280], RED);
  const area = (await picker.getByTestId('crop-area').boundingBox())!;
  const { mouse } = first.page;
  await mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await mouse.down();
  await mouse.move(area.x - 200, area.y + area.height / 2, { steps: 5 });
  await mouse.up();
  await shows(first, [110, 280], BLUE);
  await picker.getByRole('button', { name: 'Solid' }).click();
  await expect.poll(async () => near(await first.colorAt([110, 280]), BLUE)).toBe(false);
});

test('what lies below a transparent part of a picture can be clicked, opened and dragged', async ({
  first,
}) => {
  await first.createEmptyFile();
  await first.draw('r', [400, 200], [460, 240]);
  await first.press('t');
  await first.click([300, 300]);
  await first.page.keyboard.type('Hello');
  await first.press('Escape');
  await first.press('Escape');
  await first.canvas.focus();
  const file = { name: 'ring.png', mimeType: 'image/png', buffer: ring(500, 400) };
  await chooseAfter(first, () => first.press('ControlOrMeta+Shift+k'), file);
  await expect(first.layer('ring')).toBeVisible();
  await first.fill('X position', '150');
  await first.fill('Y position', '100');
  await first.press('Escape');
  await shows(first, [160, 110], RED);

  await first.click([430, 220]);
  expect(await first.selected()).toEqual(['Rectangle']);
  await first.press('Escape');
  await first.click([430, 220], { button: 'right' });
  await expect(first.page.getByRole('menu')).toBeVisible();
  expect(await first.selected()).toEqual(['Rectangle']);
  await first.press('Escape');
  await first.press('Escape');

  await first.click([160, 300]);
  expect(await first.selected()).toEqual(['ring']);
  await first.drag([550, 400], [570, 430]);
  await expect(first.field('X position')).toHaveValue('170');
  await expect(first.field('Y position')).toHaveValue('130');
  expect(await first.selected()).toEqual(['ring']);

  await first.page.mouse.dblclick(...(await first.at([310, 300])));
  await expect(first.page.getByLabel('Text content')).toHaveValue('Hello');
  await first.press('ControlOrMeta+a');
  await first.page.keyboard.type('World');
  await first.press('Escape');
  await expect.poll(() => first.outline()).toEqual(['ring', 'World', 'Rectangle']);
});

test('says why a picture was refused', async ({ first }) => {
  await first.createEmptyFile();
  await first.canvas.focus();
  const uploads = first.page.getByRole('status', { name: 'Picture uploads' });
  await chooseAfter(first, () => first.press('ControlOrMeta+Shift+k'), {
    name: 'page.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  });
  await expect(uploads).toContainText('Only PNG, JPG, WebP and GIF');
  await uploads.getByRole('button', { name: 'Dismiss' }).click();
  await expect(uploads).toHaveCount(0);
  await expect(first.layers).toHaveCount(0);
});

test('keeps a picture that could not be sent until the connection is back', async ({ first }) => {
  await first.createEmptyFile();
  await first.canvas.focus();
  const uploads = first.page.getByRole('status', { name: 'Picture uploads' });
  first.expectedProblems.push(/\/api\/blobs/);
  await first.page.route('**/api/blobs', (route) => route.abort('connectionfailed'));
  await chooseAfter(first, () => first.press('ControlOrMeta+Shift+k'), hero());
  await expect(uploads.getByRole('progressbar')).toBeVisible();
  await expect(uploads).toContainText('The server cannot be reached', { timeout: 15_000 });
  await expect(first.layers).toHaveCount(0);
  await first.page.unroute('**/api/blobs');
  await uploads.getByRole('button', { name: 'Try again' }).click();
  await expect(first.layer('hero')).toBeVisible();
  await expect(uploads).toHaveCount(0);
});

test('refuses a picture that is too large before sending it', async ({ first }) => {
  const requests: string[] = [];
  first.page.on('request', (request) => requests.push(request.url()));
  await first.page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), maxImageBytes: 1024 * 1024 } });
  });
  await first.page.reload();
  await first.createEmptyFile();
  await first.canvas.focus();
  const noise = randomBytes(700 * 700 * 4);
  const image = Object.assign(new PNG({ width: 700, height: 700 }), { data: noise });
  await chooseAfter(first, () => first.press('ControlOrMeta+Shift+k'), {
    ...hero(),
    buffer: PNG.sync.write(image),
  });
  const uploads = first.page.getByRole('status', { name: 'Picture uploads' });
  await expect(uploads).toContainText('Pictures can be up to 1 MB.');
  expect(requests.filter((url) => url.includes('/api/blobs'))).toEqual([]);
});

test('sends a large picture in parts and goes on after a lost connection', async ({
  first,
  second,
}, testInfo) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  const image = new PNG({ width: 3000, height: 3000 });
  for (let at = 0; at < image.data.length; at += 4) image.data.set([...RED, 255], at);
  // Makes this picture new for the server.
  randomBytes(400).copy(image.data);
  const content = PNG.sync.write(image, { deflateLevel: 0, filterType: 0 });
  const path = testInfo.outputPath('large.png');
  await writeFile(path, content);
  const hash = createHash('sha256').update(content).digest('hex');
  const sent: string[] = [];
  let isCut = false;
  first.expectedProblems.push(/\/api\/blobs\/uploads/);
  await first.page.route('**/api/blobs/uploads/*/parts/*', (route) => {
    const part = route.request().url().split('/').pop()!;
    if (part === '1' && !isCut) {
      isCut = true;
      return route.abort('connectionreset');
    }
    sent.push(part);
    return route.continue();
  });
  try {
    await first.canvas.focus();
    await chooseAfter(first, () => first.press('ControlOrMeta+Shift+k'), path as never);
    await expect(first.layer('large')).toBeVisible({ timeout: 20_000 });
    expect(isCut).toBe(true);
    expect(sent).toEqual(['0', '1']);
    await expect(second.layer('large')).toBeVisible();
    const stored = await second.page.request.head(`/api/blobs/${hash}`);
    expect(stored.headers()['content-length']).toBe(String(content.length));
  } finally {
    // Nobody else uses it, and every run would leave another 36 MB behind.
    await rm(join(__dirname, '../../data/blobs', hash), { force: true });
  }
});

test('shows the picture in the file list', async ({ first }) => {
  const url = await first.createEmptyFile();
  await hand(first, 'drop', hero(400, 200), [400, 300]);
  await expect(first.layer('hero')).toBeVisible();
  const id = url.split('/').pop()!;
  const isPicture = async () => {
    const response = await first.page.request.get(`/api/files/${id}/thumbnail`);
    if (!response.ok()) return false;
    const { data, width, height } = PNG.sync.read(await response.body());
    const middle = (Math.floor(height / 2) * width + Math.floor(width / 4)) * 4;
    return near([...data.subarray(middle, middle + 3)], RED);
  };
  await expect.poll(isPicture, { timeout: 10_000 }).toBe(true);
});
