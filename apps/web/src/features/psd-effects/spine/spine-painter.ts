import type { SpinePart, SpineShape } from './spine-model.js';

/** What a list of triangles can name. */
const MOST_CORNERS = 65_535;
const BLEND_NAMES = {
  ...{ normal: 'SrcOver', additive: 'Plus', multiply: 'Multiply', screen: 'Screen' },
} as const;

type Batch = {
  shape: SpineShape;
  positions: number[];
  places: number[];
  colors: number[];
  triangles: number[];
};
export type SpineLook = { opacity: number; isAdditive: boolean };

/** Draws the parts of a skeleton. Neighbours with the same picture are drawn together. */
export function paintSpine(
  ck: any,
  canvas: any,
  parts: Iterable<SpinePart>,
  pictureOf: (page: string) => any | undefined,
  { opacity, isAdditive }: SpineLook,
): void {
  let batch: Batch | undefined;
  const flush = () => {
    if (batch) paintBatch(ck, canvas, batch, pictureOf(batch.shape.page), isAdditive);
    batch = undefined;
  };
  for (const part of parts) {
    if (part.kind === 'clip') {
      flush();
      canvas.save();
      const outline = ck.Path.MakeFromCmds(commandsOf(ck, part.outline));
      if (outline) canvas.clipPath(outline, ck.ClipOp.Intersect, true);
      outline?.delete();
      continue;
    }
    if (part.kind === 'unclip') {
      flush();
      canvas.restore();
      continue;
    }
    const picture = pictureOf(part.page);
    if (!picture) continue;
    if (batch && !canJoin(batch, part)) flush();
    batch ??= { shape: part, positions: [], places: [], colors: [], triangles: [] };
    const first = batch.positions.length / 2;
    const [width, height] = [picture.width(), picture.height()];
    const [red, green, blue, alpha] = part.color;
    for (let at = 0; at < part.positions.length; at += 2) {
      batch.positions.push(part.positions[at]!, part.positions[at + 1]!);
      batch.places.push(part.uvs[at]! * width, part.uvs[at + 1]! * height);
      // With a dark color, a filter does all of the coloring.
      if (part.dark) batch.colors.push(1, 1, 1, 1);
      else batch.colors.push(red, green, blue, alpha * opacity);
    }
    for (let at = 0; at < part.triangles.length; at += 1)
      batch.triangles.push(first + part.triangles[at]!);
    if (part.dark) {
      batch.shape = { ...part, color: [red, green, blue, alpha * opacity] };
      flush();
    }
  }
  flush();
}

const canJoin = ({ shape, positions }: Batch, next: SpineShape): boolean =>
  !next.dark &&
  shape.page === next.page &&
  shape.blend === next.blend &&
  (positions.length + next.positions.length) / 2 <= MOST_CORNERS;

function commandsOf(ck: any, outline: Float32Array): number[] {
  const commands: number[] = [];
  for (let at = 0; at < outline.length; at += 2)
    commands.push(at === 0 ? ck.MOVE_VERB : ck.LINE_VERB, outline[at]!, outline[at + 1]!);
  return [...commands, ck.CLOSE_VERB];
}

function paintBatch(
  ck: any,
  canvas: any,
  { shape, positions, places, colors, triangles }: Batch,
  picture: any,
  isAdditive: boolean,
): void {
  const { TileMode, FilterMode, MipmapMode, BlendMode } = ck;
  const vertices = ck.MakeVertices(
    ck.VertexMode.Triangles,
    positions,
    places,
    new Float32Array(colors),
    triangles,
    true,
  );
  const shader = picture.makeShaderOptions(
    ...[TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.Linear],
  );
  const paint = new ck.Paint();
  paint.setShader(shader);
  paint.setBlendMode(BlendMode[isAdditive ? 'Plus' : BLEND_NAMES[shape.blend]]);
  const filter = shape.dark && tint(ck, shape.color, shape.dark);
  if (filter) paint.setColorFilter(filter);
  canvas.drawVertices(vertices, BlendMode.Modulate, paint);
  for (const used of [vertices, shader, paint, filter]) used?.delete();
}

/** White becomes the first color and black the second one, with everything between them. */
function tint(
  ck: any,
  [red, green, blue, alpha]: SpineShape['color'],
  [darkRed, darkGreen, darkBlue]: NonNullable<SpineShape['dark']>,
): any {
  return ck.ColorFilter.MakeMatrix([
    ...[red - darkRed, 0, 0, 0, darkRed],
    ...[0, green - darkGreen, 0, 0, darkGreen],
    ...[0, 0, blue - darkBlue, 0, darkBlue],
    ...[0, 0, 0, alpha, 0],
  ]);
}
