import type { PictureAlpha } from '@design-studio/renderer-api';

/** Enough to tell what is under the pointer, and small next to the picture itself. */
const MAX_SIDE = 512;

/** Remembers how solid a picture is, in cells that may each stand for several pixels. */
export function makeAlphaMap(
  ck: any,
  image: any,
  stored: { width: number; height: number },
): PictureAlpha {
  const { width, height } = stored;
  let [across, down] = [image.width(), image.height()] as [number, number];
  // The picture has a copy of each of these sizes, whose pixels stand for all of those before.
  while (Math.max(across, down) > MAX_SIDE)
    [across, down] = [Math.max(1, across >> 1), Math.max(1, down >> 1)];
  const cells = readAlpha(ck, image, across, down);
  // Photos have no transparent pixels, so there is nothing to remember about them.
  if (!cells || cells.every((alpha) => alpha === 255)) return { width, height, at: () => 1 };
  const cell = (at: number, size: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.floor((at / size) * count)));
  return {
    ...{ width, height },
    at: (x, y) => cells[cell(y, height, down) * across + cell(x, width, across)]! / 255,
  };
}

/** Nothing when there is not enough memory. */
function readAlpha(ck: any, image: any, width: number, height: number): Uint8Array | undefined {
  const surface = ck.MakeSurface(width, height);
  if (!surface) return undefined;
  const canvas = surface.getCanvas();
  canvas.clear(ck.TRANSPARENT);
  const all = ck.LTRBRect(0, 0, image.width(), image.height());
  const { Nearest } = ck.FilterMode;
  canvas.drawImageRectOptions(
    image,
    all,
    ck.LTRBRect(0, 0, width, height),
    Nearest,
    ck.MipmapMode.Nearest,
  );
  surface.flush();
  const pixels = canvas.readPixels(0, 0, {
    ...{ width, height, colorType: ck.ColorType.RGBA_8888 },
    ...{ alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB },
  }) as Uint8Array | null;
  surface.dispose();
  if (!pixels) return undefined;
  const cells = new Uint8Array(width * height);
  for (let at = 0; at < cells.length; at += 1) cells[at] = pixels[at * 4 + 3]!;
  return cells;
}
