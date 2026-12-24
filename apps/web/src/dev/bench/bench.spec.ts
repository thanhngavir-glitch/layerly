import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
test('benchmark page renders', async ({ page, browserName }) => { test.setTimeout(240000); await page.goto('/dev/bench'); await expect(page.getByRole('heading',{name:'Benchmark Canvas'})).toBeVisible(); const result = page.getByTestId('benchmark-result'); await expect(result).toContainText('nodes', {timeout:180000}); const parsed = JSON.parse(await result.textContent() ?? '{}') as { nodes:number; gpuRenderer:string; zoomOut:{ frames:number; frameDropRatePercent:number; cpuP95Ms:number }; normalPanZoom:{ frames:number; frameDropRatePercent:number; cpuP95Ms:number } }; expect(parsed.nodes).toBe(10000); expect(parsed.zoomOut.frames).toBe(299); expect(parsed.normalPanZoom.frames).toBe(299); for (const measuredCase of [parsed.zoomOut, parsed.normalPanZoom]) { expect(measuredCase.frameDropRatePercent).toBeLessThanOrEqual(5); expect(measuredCase.cpuP95Ms).toBeLessThanOrEqual(8); } if (browserName === 'chromium') expect(parsed.gpuRenderer).not.toContain('SwiftShader'); console.log(`BENCHMARK_RESULT ${await result.textContent()}`); });
test('DocumentStore to SceneGraph to CanvasKit matches the golden image', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Golden pixels are defined against the Chromium CanvasKit surface');
  await page.goto('/dev/bench?golden');
  await expect(page.getByTestId('golden-ready')).toHaveText('ready', { timeout: 30000 });
  const actual = PNG.sync.read(await page.getByTestId('golden-canvas').screenshot());
  const fixturePath = resolve('apps/web/src/dev/bench/fixtures/scene-golden.png');
  if (process.env.UPDATE_GOLDEN === '1') {
    writeFileSync(fixturePath, PNG.sync.write(actual));
    return;
  }
  const golden = PNG.sync.read(readFileSync(fixturePath));
  expect(actual.width).toBe(golden.width);
  expect(actual.height).toBe(golden.height);
  const diff = new PNG({ width: actual.width, height: actual.height });
  expect(pixelmatch(actual.data, golden.data, diff.data, actual.width, actual.height, { threshold: 0.1 })).toBe(0);
});
test('CanvasKit creates a Display P3 surface when the browser supports it', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Display P3 smoke is run on the Chromium WebGL surface');
  await page.goto('/dev/bench?golden&display-p3');
  await expect(page.getByTestId('golden-ready')).toHaveText('ready', { timeout: 30000 });
});
test('CanvasKit renders selection and handle overlays', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Overlay pixel smoke is run on Chromium');
  await page.goto('/dev/bench?golden&overlay');
  await expect(page.getByTestId('golden-ready')).toHaveText('ready', { timeout: 30000 });
  const actual = PNG.sync.read(await page.getByTestId('golden-canvas').screenshot());
  const golden = PNG.sync.read(readFileSync(resolve('apps/web/src/dev/bench/fixtures/scene-golden.png')));
  const diff = new PNG({ width: actual.width, height: actual.height });
  expect(pixelmatch(actual.data, golden.data, diff.data, actual.width, actual.height, { threshold: 0.1 })).toBeGreaterThan(0);
});
