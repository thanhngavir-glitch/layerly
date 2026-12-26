import { crop, visibleBounds } from '@design-studio/psd-io';
import type { Matrix, PlacedPixels } from '@design-studio/psd-io/save';
import { drawPixels, toImage } from './canvaskit.js';

const MARGIN = 2;

/**
 * The pixels of a layer after its place, size or angle changed. They get softer when they grow,
 * until Photoshop draws the text or smart object again from what it is made of.
 */
export function transformPixels(
  ck: any,
  pixels: PlacedPixels,
  matrix: Matrix,
): PlacedPixels | undefined {
  const { x, y, width, height } = pixels;
  const [a, b, c, d, e, f] = matrix;
  const corners = [
    [x, y],
    [x + width, y],
    [x, y + height],
    [x + width, y + height],
  ].map(([left, top]) => [a * left! + c * top! + e, b * left! + d * top! + f] as const);
  const sides = [0, 1].map((axis) => corners.map((corner) => corner[axis]!));
  const [left, top] = sides.map((side) => Math.floor(Math.min(...side)) - MARGIN) as [
    number,
    number,
  ];
  const [right, bottom] = sides.map((side) => Math.ceil(Math.max(...side)) + MARGIN) as [
    number,
    number,
  ];
  const image = toImage(ck, pixels);
  const smooth = image.makeCopyWithDefaultMipmaps();
  try {
    const area = { x: left, y: top, width: right - left, height: bottom - top };
    const isSmaller = Math.abs(a * d - b * c) < 1;
    const drawn = drawPixels(ck, area, (canvas) => {
      canvas.concat([a, c, e, b, d, f, 0, 0, 1]);
      if (isSmaller)
        canvas.drawImageOptions(smooth, x, y, ck.FilterMode.Linear, ck.MipmapMode.Linear, null);
      else canvas.drawImageCubic(image, x, y, 1 / 3, 1 / 3, null);
    });
    const seen = visibleBounds(drawn);
    return seen && { ...crop(drawn, seen), x: area.x + seen.x, y: area.y + seen.y };
  } finally {
    smooth.delete();
    image.delete();
  }
}
