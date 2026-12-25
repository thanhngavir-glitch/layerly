import type { Rect } from './manifest.js';

/** Red, green, blue and alpha, not multiplied by alpha. */
export type Pixels = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

export function unionRect(a: Rect | undefined, b: Rect | undefined): Rect | undefined {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export function intersectRect(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

/** The smallest box around every pixel that is not fully transparent. */
export function visibleBounds({ width, height, data }: Pixels): Rect | undefined {
  const rowHasPixels = (y: number) => {
    for (let at = y * width * 4 + 3, end = at + width * 4; at < end; at += 4)
      if (data[at]) return true;
    return false;
  };
  let top = 0;
  while (top < height && !rowHasPixels(top)) top += 1;
  if (top === height) return undefined;
  let bottom = height - 1;
  while (!rowHasPixels(bottom)) bottom -= 1;
  let left = width;
  let right = -1;
  for (let y = top; y <= bottom; y += 1) {
    const row = y * width * 4 + 3;
    for (let x = 0; x < left; x += 1) if (data[row + x * 4]) left = x;
    for (let x = width - 1; x > right; x -= 1) if (data[row + x * 4]) right = x;
  }
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function crop(pixels: Pixels, area: Rect): Pixels {
  if (area.x === 0 && area.y === 0 && area.width === pixels.width && area.height === pixels.height)
    return pixels;
  const data = new Uint8ClampedArray(area.width * area.height * 4);
  for (let y = 0; y < area.height; y += 1) {
    const from = ((area.y + y) * pixels.width + area.x) * 4;
    data.set(pixels.data.subarray(from, from + area.width * 4), y * area.width * 4);
  }
  return { width: area.width, height: area.height, data };
}
