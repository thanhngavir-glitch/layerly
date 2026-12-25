/** One byte for each pixel: how much of it is covered. */
export type Coverage = { width: number; height: number; data: Uint8Array };

/**
 * The pixels that can be reached from one that is fully covered. `rest` is how much further the
 * radius goes than their distance, on the scale of coverage.
 */
function brush(radius: number): { dx: number; dy: number; rest: number }[] {
  const reach = Math.ceil(radius + 1);
  const offsets = [];
  for (let dy = -reach; dy <= reach; dy += 1)
    for (let dx = -reach; dx <= reach; dx += 1) {
      const rest = Math.round((radius - Math.hypot(dx, dy)) * 255);
      if (rest > -255) offsets.push({ dx, dy, rest });
    }
  return offsets;
}

/**
 * Grows a shape evenly in every direction. The coverage of a pixel on the edge tells how far
 * into it the shape reaches, so the grown edge is just as soft and lies exactly `radius` away.
 */
export function grow(shape: Coverage, radius: number): Coverage {
  const { width, height, data } = shape;
  const grown = new Uint8Array(data);
  if (radius <= 0) return { width, height, data: grown };
  // The inside of a shape cannot add anything its edge does not already reach.
  const isEdge = (x: number, y: number, value: number) =>
    x === 0 ||
    y === 0 ||
    x === width - 1 ||
    y === height - 1 ||
    data[y * width + x - 1]! < value ||
    data[y * width + x + 1]! < value ||
    data[(y - 1) * width + x]! < value ||
    data[(y + 1) * width + x]! < value;
  const offsets = brush(radius);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const value = data[y * width + x]!;
      if (value === 0 || !isEdge(x, y, value)) continue;
      for (const { dx, dy, rest } of offsets) {
        const toX = x + dx;
        const toY = y + dy;
        if (toX < 0 || toY < 0 || toX >= width || toY >= height) continue;
        const at = toY * width + toX;
        const covered = Math.min(255, value + rest);
        if (covered > grown[at]!) grown[at] = covered;
      }
    }
  return { width, height, data: grown };
}

/** Shrinks a shape evenly. Everything beyond the picture counts as empty. */
export function shrink(shape: Coverage, radius: number): Coverage {
  const margin = Math.ceil(radius) + 1;
  const width = shape.width + margin * 2;
  const height = shape.height + margin * 2;
  const outside = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < shape.height; y += 1)
    for (let x = 0; x < shape.width; x += 1)
      outside[(y + margin) * width + x + margin] = 255 - shape.data[y * shape.width + x]!;
  const grown = grow({ width, height, data: outside }, radius).data;
  const data = new Uint8Array(shape.data.length);
  for (let y = 0; y < shape.height; y += 1)
    for (let x = 0; x < shape.width; x += 1)
      data[y * shape.width + x] = 255 - grown[(y + margin) * width + x + margin]!;
  return { width: shape.width, height: shape.height, data };
}
