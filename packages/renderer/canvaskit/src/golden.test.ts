import { describe, expect, it } from 'vitest';
import pixelmatch from 'pixelmatch';
import CanvasKitInit from './canvaskit-init.js';

describe('render golden comparison', () => {
  it('compares a CanvasKit raster against a golden RGBA image', async () => {
    const canvasKit = await CanvasKitInit({ locateFile: () => new URL('../assets/canvaskit.wasm', import.meta.url).toString() });
    const surface = canvasKit.MakeSurface(2, 1);
    expect(surface).toBeTruthy();
    const paint = new canvasKit.Paint();
    paint.setColor(canvasKit.Color4f(1, 0, 0, 1));
    surface.getCanvas().drawRect(canvasKit.LTRBRect(0, 0, 1, 1), paint);
    surface.flush();
    const actual = surface.getCanvas().readPixels(0, 0, {
      width: 2,
      height: 1,
      colorType: canvasKit.ColorType.RGBA_8888,
      alphaType: canvasKit.AlphaType.Unpremul,
      colorSpace: canvasKit.ColorSpace.SRGB,
    }) as Uint8Array;
    const golden = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]);
    const diff = new Uint8Array(actual.length);
    expect(pixelmatch(actual, golden, diff, 2, 1, { threshold: 0.1 })).toBe(0);
    paint.delete();
    surface.dispose();
  });
});
