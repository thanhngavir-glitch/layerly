// Measures how smoothly the Layers panel scrolls with 10,000 rows. Needs a running `pnpm demo`.
// Usage: pnpm bench:layers [chromium|firefox|webkit ...]
import { chromium, firefox, webkit } from '@playwright/test';

const port = Number(process.env.DEMO_PORT ?? 4322);
const LAYERS = 10_000;
const FRAMES = 300;
const engines = { chromium, firefox, webkit };
const names = process.argv.slice(2);

const percentile = (values, part) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * part) - 1];
const round = (value) => Math.round(value * 100) / 100;

/** Runs in the page. The editor has no global for this, so the store is found through React. */
function fill(count) {
  const root = document.getElementById('root');
  const stack = [root[Object.keys(root).find((key) => key.startsWith('__reactContainer$'))]];
  while (stack.length) {
    const fiber = stack.pop();
    const store = fiber.memoizedProps?.controller?.store;
    if (store) {
      const page = store.getChildren()[0];
      store.transact('bench', () => {
        for (let index = 0; index < count; index += 1)
          store.createNode('RECTANGLE', page, {
            name: `Layer ${index + 1}`,
            bounds: { x: (index % 100) * 30, y: Math.floor(index / 100) * 30, width: 20, height: 20 },
          });
      });
      return;
    }
    if (fiber.sibling) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
  }
  throw new Error('No editor on this page');
}

/** Runs in the page. Scrolls a little in every frame, down through the whole list. */
async function scroll(frames) {
  const list = document.querySelector('.layers__scroll');
  const distance = (list.scrollHeight - list.clientHeight) / frames;
  const intervals = [];
  let rows = 0;
  let previous = await new Promise(requestAnimationFrame);
  for (let frame = 0; frame < frames; frame += 1) {
    list.scrollTop += distance;
    list.dispatchEvent(new Event('scroll'));
    const now = await new Promise(requestAnimationFrame);
    intervals.push(now - previous);
    previous = now;
    rows = Math.max(rows, list.querySelectorAll('[role=treeitem]').length);
  }
  return { intervals, rows, height: list.scrollHeight };
}

for (const name of names.length ? names : Object.keys(engines)) {
  const browser = await engines[name].launch();
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 900 },
  });
  // Safari only keeps the session with HTTPS.
  const address = name === 'webkit' ? `https://localhost:${port + 1}` : `http://localhost:${port}`;
  await page.goto(`${address}/?as=1`);
  await page.getByRole('button', { name: 'Create' }).click();
  await page.locator('.sync-state.is-saved').waitFor();
  await page.evaluate(fill, LAYERS);
  await page.getByRole('treeitem', { name: `Layer ${LAYERS}`, exact: true }).waitFor();
  await page.locator('.sync-state.is-saved').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  const { intervals, rows, height } = await page.evaluate(scroll, FRAMES);
  const period = percentile(intervals, 0.5);
  console.log(
    JSON.stringify({
      engine: name,
      layers: LAYERS,
      listHeight: height,
      rowsInPage: rows,
      framePeriodMs: round(period),
      frameP95Ms: round(percentile(intervals, 0.95)),
      frameMaxMs: round(Math.max(...intervals)),
      droppedPercent: round((intervals.filter((ms) => ms > period * 1.5).length / FRAMES) * 100),
    }),
  );
  const id = page.url().split('/').pop();
  await page.goto('about:blank');
  await page.request.delete(`${address}/api/files/${id}`);
  await browser.close();
}
