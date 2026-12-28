// Measures how smoothly a PSD with many effects is drawn, standing still and while somebody moves
// around on it. Needs a running `pnpm demo`.
// Usage: pnpm bench:effects [chromium|firefox|webkit ...]
import { createRequire } from 'node:module';
import { chromium, firefox, webkit, type APIRequestContext } from '@playwright/test';
import { joinWebp } from '../packages/engine/effects/src/samples.js';
import { makePsd, type MadeLayer } from '../packages/engine/io/psd/src/samples.js';

const sharp = createRequire(new URL('../apps/server/package.json', import.meta.url))('sharp');
const port = Number(process.env.DEMO_PORT ?? 4322);
const engines = { chromium, firefox, webkit };
type EngineName = keyof typeof engines;
const names = process.argv.slice(2) as EngineName[];
const SECONDS = 4;
const [WIDTH, HEIGHT] = [1080, 1920];
const LAYERS = 40;

const percentile = (values: readonly number[], part: number) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * part) - 1]!;
const round = (value: number) => Math.round(value * 10) / 10;

/** A soft light that turns, partly transparent, with some noise so that it is not too easy. */
async function animation(seed: number, side: { width: number; height: number }, count: number) {
  const pictures: Buffer[] = [];
  const draw = async (index: number) => {
    const { width, height } = side;
    const data = Buffer.alloc(width * height * 4);
    const angle = (index / count) * Math.PI * 2;
    const [cx, cy] = [width * (0.5 + Math.cos(angle) / 5), height * (0.5 + Math.sin(angle) / 5)];
    for (let y = 0; y < height; y += 1)
      for (let x = 0; x < width; x += 1) {
        const near = Math.max(0, 1 - Math.hypot(x - cx, y - cy) / (width / 2));
        const at = (y * width + x) * 4;
        const noise = ((x * 7 + y * 13 + index * 5) % 16) * 2;
        data[at] = Math.min(255, 180 + seed * 3 + noise);
        data[at + 1] = Math.min(255, 255 * near + noise);
        data[at + 2] = (seed * 40) % 256;
        data[at + 3] = 255 * near;
      }
    const raw = { width, height, channels: 4 };
    pictures[index] = await sharp(data, { raw }).webp({ quality: 75, effort: 0 }).toBuffer();
  };
  for (let index = 0; index < count; index += 4)
    await Promise.all([0, 1, 2, 3].filter((i) => index + i < count).map((i) => draw(index + i)));
  return joinWebp(side, pictures, 40);
}

const layers = Array.from({ length: LAYERS }, (_, index): MadeLayer => {
  const [left, top] = index === 0 ? [0, 0] : [(index * 137) % 700, (index * 211) % 1500];
  const [width, height] = index === 0 ? [WIDTH, HEIGHT] : [380, 300];
  const paint = [(index * 60) % 256, 90, (index * 35) % 256, 255] as const;
  return {
    ...{ id: index + 1, name: `Layer ${index}`, left, top, right: left + width, paint },
    ...{ bottom: top + height, opacity: index % 3 ? 1 : 0.8 },
    ...(index % 10 === 9 && { blendMode: 'multiply' as const }),
  };
});

/** Runs in the page. Counts what is decoded and what is in memory at the same time. */
function watchDecoding() {
  const stats = { decoded: 0, bytes: 0, most: 0 };
  Object.assign(window, { stats });
  const sizes = new WeakMap<ImageBitmap, number>();
  const count = (bitmap: ImageBitmap) => {
    sizes.set(bitmap, bitmap.width * bitmap.height * 4);
    stats.bytes += sizes.get(bitmap)!;
    stats.most = Math.max(stats.most, stats.bytes);
    return bitmap;
  };
  const make = window.createImageBitmap.bind(window);
  window.createImageBitmap = (async (...input: Parameters<typeof make>) =>
    count(await make(...input))) as typeof window.createImageBitmap;
  // Effects are decoded outside of the page.
  window.Worker = class extends Worker {
    constructor(...input: ConstructorParameters<typeof Worker>) {
      super(...input);
      this.addEventListener('message', ({ data }) => {
        if (!(data.bitmap instanceof ImageBitmap)) return;
        stats.decoded += 1;
        count(data.bitmap);
      });
    }
  };
  const close = ImageBitmap.prototype.close;
  ImageBitmap.prototype.close = function () {
    stats.bytes -= sizes.get(this) ?? 0;
    sizes.delete(this);
    close.call(this);
  };
}

/** Runs in the page. */
async function measure({ seconds, isPanning }: { seconds: number; isPanning: boolean }) {
  const { stats } = window as unknown as {
    stats: { decoded: number; bytes: number; most: number };
  };
  const canvas = document.querySelector('.viewer-canvas')!;
  const intervals: number[] = [];
  const before = stats.decoded;
  stats.most = stats.bytes;
  const start = await new Promise(requestAnimationFrame);
  for (let previous = start, step = 0; previous - start < seconds * 1000; step += 1) {
    if (isPanning) {
      const deltaY = Math.floor(step / 30) % 2 ? -8 : 8;
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
    }
    const now = await new Promise(requestAnimationFrame);
    intervals.push(now - previous);
    previous = now;
  }
  return { intervals, decoded: (stats.decoded - before) / seconds, most: stats.most };
}

const small = await Promise.all(
  Array.from({ length: 20 }, (_, seed) => animation(seed, { width: 180, height: 164 }, 75)),
);
const large = [];
for (const seed of [31, 32, 33])
  large.push(await animation(seed, { width: 1080, height: 1080 }, 372));
const megabytes = (files: Buffer[]) =>
  round(files.reduce((sum, { length }) => sum + length, 0) / files.length / 1e6);
console.log(JSON.stringify({ smallMB: megabytes(small), largeMB: megabytes(large) }));

const post = async (request: APIRequestContext, path: string, data: object | Buffer) => {
  const headers = Buffer.isBuffer(data) ? { 'content-type': 'application/octet-stream' } : {};
  const answer = await request.post(path, { data, headers });
  if (!answer.ok()) throw new Error(`${path}: ${await answer.text()}`);
  return answer.json();
};

for (const name of names.length > 0 ? names : (Object.keys(engines) as EngineName[])) {
  const args = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'];
  const browser = await engines[name].launch(name === 'chromium' ? { args } : {});
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  // The tool that runs this file gives names to functions with a helper that pages do not have.
  await page.addInitScript('globalThis.__name = (value) => value');
  await page.addInitScript(watchDecoding);
  // Safari only keeps the session with HTTPS.
  const address = name === 'webkit' ? `https://localhost:${port + 1}` : `http://localhost:${port}`;
  await page.goto(`${address}/?as=1`);
  await page.getByRole('button', { name: 'Create' }).waitFor();
  const { request } = page.context();
  const folder = await post(request, `${address}/api/projects`, { name: `Bench ${Date.now()}` });
  try {
    for (const [scene, files] of Object.entries({
      'no effects': [],
      '20 small': small,
      '17 small, 3 large': [...small.slice(3), ...large],
    })) {
      const content = Buffer.from(makePsd(WIDTH, HEIGHT, layers));
      const { hash } = await post(request, `${address}/api/blobs`, content);
      const psd = await post(request, `${address}/api/projects/${folder.id}/psds`, {
        ...{ name: `${scene}.psd`, hash },
      });
      for (const [index, file] of files.entries()) {
        const stored = await post(request, `${address}/api/effect-files`, file);
        const isAdditive = index % 4 === 0;
        await post(request, `${address}/api/psds/${psd.id}/effects`, {
          ...{ kind: 'picture', name: `Effect ${index}` },
          files: [{ role: 'picture', name: 'a.webp', hash: stored.hash }],
          look: {
            ...{ x: 150 + ((index * 190) % 800), y: 200 + ((index * 330) % 1500) },
            ...{ scale: 1 + (index % 3) / 2, blend: isAdditive ? 'additive' : 'normal' },
            anchor: { side: 'above', path: [`Layer ${(index * 2) % LAYERS}`], nth: 0 },
          },
        });
      }
      for (let ready = false; !ready; ) {
        await page.waitForTimeout(200);
        ready =
          (await (await request.get(`${address}/api/psds/${psd.id}`)).json()).status === 'ready';
      }
      await page.goto(`${address}/psd/${psd.id}`);
      await page.locator('[data-shows=layers]').waitFor();
      await page.waitForTimeout(files.length > 0 ? 4000 : 1000);
      for (const isPanning of [false, true]) {
        const result = await page.evaluate(measure, { seconds: SECONDS, isPanning });
        const { intervals } = result;
        const mean = intervals.reduce((sum, ms) => sum + ms, 0) / intervals.length;
        console.log(
          JSON.stringify({
            ...{ engine: name, scene, moving: isPanning, fps: round(1000 / mean) },
            ...{ p50: round(percentile(intervals, 0.5)), p95: round(percentile(intervals, 0.95)) },
            ...{ longest: round(Math.max(...intervals)), decodedPerSecond: round(result.decoded) },
            decodedMB: round(result.most / 1e6),
          }),
        );
      }
    }
  } finally {
    await page.goto('about:blank');
    await request.delete(`${address}/api/projects/${folder.id}`);
    await browser.close();
  }
}
