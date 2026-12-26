import {
  expandNode,
  type Paint,
  type RenderNode,
  type RenderScope,
  type RenderStroke,
  type Rgba,
  type SceneDiff,
  type TextBlock,
  type Viewport,
} from '@design-studio/renderer-api';
import {
  identityMatrix,
  intersectsRect,
  multiplyMatrix,
  placeImage,
  scaleMatrix,
  unionRects,
  type Matrix,
  type PathData,
  type Rect,
} from '@design-studio/geometry';
import type { ParagraphShaper } from './text-shaper.js';
import type { PictureLibrary } from './picture-library.js';

/** Neighbours in paint order that are recorded, replayed and discarded together. */
type Chunk = { ids: string[]; bounds?: Rect; pictures: Map<number, any> };

const CHUNK_SIZE = 200;
/** Nodes that take up fewer pixels than this are painted as plain rectangles. */
const SPECK_PIXELS = 4;
/** Shown in place of a picture that has not arrived or cannot be read. */
const WAITING: Rgba = [0.5, 0.5, 0.5, 0.2];

/**
 * The size, in world units, below which nodes are specks. It changes only when the zoom halves, so
 * pictures can be used again while zooming. Zero above 25%, where specks are rare.
 */
function speckSize(zoom: number): number {
  return zoom > 0.25 ? 0 : SPECK_PIXELS * 2 ** Math.floor(-Math.log2(zoom));
}

/**
 * Paints the document. Nodes are recorded in pictures of consecutive paint order, so a frame only
 * replays the pictures in view and an edit only records its own picture again.
 */
export class ScenePainter {
  private readonly nodes = new Map<string, RenderNode>();
  private readonly paths = new Map<string, any>();
  private readonly strokePaths = new Map<string, any>();
  private readonly fill: any;
  private readonly line: any;
  private chunks: Chunk[] = [];
  private readonly chunkOf = new Map<string, Chunk>();

  constructor(
    private readonly ck: any,
    private readonly pictures?: Pick<PictureLibrary, 'get'>,
    private readonly shaper?: ParagraphShaper,
  ) {
    this.fill = new ck.Paint();
    this.fill.setStyle(ck.PaintStyle.Fill);
    this.fill.setAntiAlias(true);
    this.line = new ck.Paint();
    this.line.setStyle(ck.PaintStyle.Stroke);
    this.line.setAntiAlias(true);
  }

  get size(): number {
    return this.nodes.size;
  }

  apply(diff: SceneDiff): void {
    for (const id of diff.remove) {
      this.forgetPath(id);
      this.nodes.delete(id);
      this.invalidate(this.chunkOf.get(id));
      this.chunkOf.delete(id);
    }
    for (const node of diff.upsert) {
      if (this.nodes.get(node.id)?.path !== node.path) this.forgetPath(node.id);
      this.nodes.set(node.id, node);
      this.invalidate(this.chunkOf.get(node.id));
    }
    if (diff.order) this.arrange(diff.order);
  }

  /** The world box around everything on the page. */
  contentBounds(): Rect | undefined {
    return unionRects([...this.nodes.values()].map((node) => node.paintBounds));
  }

  /** The pictures used anywhere on the page. */
  pictureHashes(): Set<string> {
    const hashes = new Set<string>();
    for (const node of this.nodes.values())
      for (const part of partsOf(node))
        for (const { image } of paintsOf(part)) if (image) hashes.add(image.hash);
    return hashes;
  }

  /** Paints the layers that use a picture again, because it became available. */
  pictureChanged(hash: string): void {
    for (const chunk of this.chunks)
      if (
        chunk.pictures.size > 0 &&
        chunk.ids.some((id) =>
          partsOf(this.nodes.get(id)!).some((part) =>
            paintsOf(part).some(({ image }) => image?.hash === hash),
          ),
        )
      )
        this.invalidate(chunk);
  }

  /** Paints all texts again, because a font became available. */
  fontsChanged(): void {
    for (const chunk of this.chunks)
      if (chunk.ids.some((id) => partsOf(this.nodes.get(id)!).some(({ text }) => text)))
        this.invalidate(chunk);
  }

  textBlocks(): TextBlock[] {
    return [...this.nodes.values()].flatMap((node) =>
      partsOf(node).flatMap(({ text }) => (text ? [text] : [])),
    );
  }

  /** Returns how many nodes were inside the view. */
  paint(canvas: any, viewport: Viewport): number {
    const { x, y, zoom, width, height, pixelRatio = 1 } = viewport;
    const view = { x, y, width: width / zoom, height: height / zoom };
    const smallest = speckSize(zoom);
    let visible = 0;
    canvas.save();
    canvas.scale(zoom * pixelRatio, zoom * pixelRatio);
    canvas.translate(-x, -y);
    for (const chunk of this.chunks) {
      chunk.bounds ??= unionRects(chunk.ids.map((id) => this.nodes.get(id)!.paintBounds));
      if (!chunk.bounds || !touches(chunk.bounds, view)) continue;
      let picture = chunk.pictures.get(smallest);
      if (!picture) {
        picture = this.record(chunk, smallest);
        chunk.pictures.set(smallest, picture);
      }
      canvas.drawPicture(picture);
      for (const id of chunk.ids)
        if (intersectsRect(this.nodes.get(id)!.paintBounds, view)) visible += 1;
    }
    canvas.restore();
    return visible;
  }

  dispose(): void {
    this.chunks.forEach((chunk) => this.invalidate(chunk));
    for (const paths of [this.paths, this.strokePaths])
      for (const path of paths.values()) path.delete();
    this.fill.delete();
    this.line.delete();
  }

  private arrange(order: string[]): void {
    const previous = this.chunks;
    this.chunks = [];
    for (let start = 0; start < order.length; ) {
      const ids: string[] = [];
      // An instance counts as all of the layers that it shows.
      for (let size = 0; size < CHUNK_SIZE && start < order.length; start += 1) {
        ids.push(order[start]!);
        size += partsOf(this.nodes.get(order[start]!)!).length;
      }
      const old = previous[this.chunks.length];
      const same = old?.ids.length === ids.length && old.ids.every((id, at) => id === ids[at]);
      const chunk = same ? old : { ids, pictures: new Map() };
      if (!same) {
        this.invalidate(old);
        for (const id of ids) this.chunkOf.set(id, chunk);
      }
      this.chunks.push(chunk);
    }
    previous.slice(this.chunks.length).forEach((chunk) => this.invalidate(chunk));
  }

  private invalidate(chunk: Chunk | undefined): void {
    if (!chunk) return;
    for (const picture of chunk.pictures.values()) picture.delete();
    chunk.pictures.clear();
    chunk.bounds = undefined;
  }

  private record(chunk: Chunk, smallest: number): any {
    const { x, y, width, height } = chunk.bounds!;
    const recorder = new this.ck.PictureRecorder();
    const canvas = recorder.beginRecording(this.ck.LTRBRect(x, y, x + width, y + height));
    let open: readonly RenderScope[] = [];
    for (const id of chunk.ids) {
      const node = this.nodes.get(id)!;
      const isSpeck = Math.max(node.bounds.width, node.bounds.height) < smallest;
      for (const part of isSpeck ? [node] : expandNode(node)) {
        open = this.switchScopes(canvas, open, part.scopes);
        if (isSpeck || Math.max(part.bounds.width, part.bounds.height) < smallest)
          this.drawSpeck(canvas, part);
        else this.drawNode(canvas, part);
        // Only the paths of the layers on the page itself are known by when they change.
        if (node.content) this.forgetPath(part.id);
      }
    }
    this.switchScopes(canvas, open, []);
    const picture = recorder.finishRecordingAsPicture();
    recorder.delete();
    return picture;
  }

  /** Leaves the scopes that ended and enters the new ones, keeping what both have in common. */
  private switchScopes(
    canvas: any,
    from: readonly RenderScope[],
    to: readonly RenderScope[],
  ): readonly RenderScope[] {
    if (from === to) return to;
    let shared = 0;
    while (shared < from.length && from[shared] === to[shared]) shared += 1;
    for (let index = from.length; index > shared; index -= 1) canvas.restore();
    for (const scope of to.slice(shared)) {
      if (scope.kind === 'opacity') {
        this.fill.setColor(this.ck.Color4f(0, 0, 0, scope.opacity));
        canvas.saveLayer(this.fill);
      } else {
        canvas.save();
        const path = makePath(this.ck, scope.path, scope.transform);
        canvas.clipPath(path, this.ck.ClipOp.Intersect, true);
        path.delete();
      }
    }
    return to;
  }

  private drawSpeck(canvas: any, node: RenderNode): void {
    const [paint] = partsOf(node).flatMap(({ text, fills, stroke }) => {
      // Letters cover less than half of their box.
      const main = text
        ? { color: text.runs[0]!.look.color, opacity: 0.4 }
        : (fills?.[0] ?? stroke?.paints[0]);
      return main ? [main] : [];
    });
    if (!paint) return;
    const { x, y, width, height } = node.bounds;
    this.fill.setColor(this.color(paint.color, paint.opacity));
    this.fill.setAntiAlias(false);
    canvas.drawRect4f(x, y, x + width, y + height, this.fill);
    this.fill.setAntiAlias(true);
  }

  private drawNode(canvas: any, node: RenderNode): void {
    canvas.save();
    canvas.concat(toSkMatrix(node.transform));
    if (node.text) {
      this.shaper?.draw(canvas, node.text);
      canvas.restore();
      return;
    }
    for (const paint of node.fills ?? [])
      this.withPaint(this.fill, paint, () => this.drawOutline(canvas, node, this.fill, 0));
    if (node.stroke) this.drawStroke(canvas, node, node.stroke);
    canvas.restore();
  }

  private drawOutline(
    canvas: any,
    node: RenderNode,
    paint: any,
    inset: number,
    isStroke = false,
  ): void {
    const { shape } = node;
    // Dashes start where the path starts, which is another place than on an oval.
    const isDashed = isStroke && node.stroke!.dash.some((length) => length > 0);
    if (shape?.kind === 'RECT')
      canvas.drawRect4f(inset, inset, shape.width - inset, shape.height - inset, paint);
    else if (shape?.kind === 'OVAL' && inset === 0 && !isDashed)
      canvas.drawOval(this.ck.LTRBRect(0, 0, shape.width, shape.height), paint);
    else if (node.path) canvas.drawPath(this.pathOf(node, isStroke), paint);
  }

  private drawStroke(canvas: any, node: RenderNode, stroke: RenderStroke): void {
    const { ck, line } = this;
    const rectangle = node.shape?.kind === 'RECT';
    const clipped = stroke.align !== 'CENTER' && !rectangle;
    line.setStrokeWidth(clipped ? stroke.width * 2 : stroke.width);
    line.setStrokeCap(
      stroke.cap === 'ROUND'
        ? ck.StrokeCap.Round
        : stroke.cap === 'SQUARE'
          ? ck.StrokeCap.Square
          : ck.StrokeCap.Butt,
    );
    line.setStrokeJoin(
      stroke.join === 'ROUND'
        ? ck.StrokeJoin.Round
        : stroke.join === 'BEVEL'
          ? ck.StrokeJoin.Bevel
          : ck.StrokeJoin.Miter,
    );
    const dash = stroke.dash.length % 2 ? [...stroke.dash, ...stroke.dash] : stroke.dash;
    const effect = dash.some((length) => length > 0) ? ck.PathEffect.MakeDash(dash, 0) : null;
    line.setPathEffect(effect);
    if (clipped) {
      canvas.save();
      const op = stroke.align === 'INSIDE' ? ck.ClipOp.Intersect : ck.ClipOp.Difference;
      canvas.clipPath(this.pathOf(node), op, true);
    }
    const inset =
      !rectangle || stroke.align === 'CENTER'
        ? 0
        : stroke.align === 'INSIDE'
          ? stroke.width / 2
          : -stroke.width / 2;
    for (const paint of stroke.paints) {
      this.withPaint(line, paint, () => this.drawOutline(canvas, node, line, inset, true));
      if (stroke.head) {
        const head = makePath(ck, stroke.head);
        this.fill.setColor(this.color(paint.color, paint.opacity));
        canvas.drawPath(head, this.fill);
        head.delete();
      }
    }
    if (clipped) canvas.restore();
    line.setPathEffect(null);
    effect?.delete();
  }

  private withPaint(target: any, paint: Paint, draw: () => void): void {
    const shader = paint.image && this.shaderFor(paint.image);
    target.setColor(this.color(paint.image && !shader ? WAITING : paint.color, paint.opacity));
    if (shader) target.setShader(shader);
    draw();
    if (shader) {
      target.setShader(null);
      shader.delete();
    }
  }

  /** Nothing until the picture has arrived. */
  private shaderFor(fill: NonNullable<Paint['image']>): any {
    const picture = this.pictures?.get(fill.hash);
    if (!picture) return undefined;
    const { ck } = this;
    const { image } = picture;
    const stored = placeImage(fill, fill.box, picture);
    const shrunk = scaleMatrix(picture.width / image.width(), picture.height / image.height());
    const edge =
      fill.mode === 'TILE'
        ? ck.TileMode.Repeat
        : fill.mode === 'FILL'
          ? ck.TileMode.Clamp
          : ck.TileMode.Decal;
    return image.makeShaderOptions(
      edge,
      edge,
      ck.FilterMode.Linear,
      ck.MipmapMode.Linear,
      toSkMatrix(multiplyMatrix(stored, shrunk)),
    );
  }

  private color([r, g, b, a]: Rgba, opacity = 1): any {
    return this.ck.Color4f(r, g, b, a * opacity);
  }

  private pathOf(node: RenderNode, isStroke = false): any {
    const own = isStroke && node.strokePath;
    const paths = own ? this.strokePaths : this.paths;
    let path = paths.get(node.id);
    if (!path) {
      path = makePath(this.ck, own || node.path!);
      paths.set(node.id, path);
    }
    return path;
  }

  private forgetPath(id: string): void {
    for (const paths of [this.paths, this.strokePaths]) {
      paths.get(id)?.delete();
      paths.delete(id);
    }
  }
}

/** What a node consists of, without putting it in its place. */
const partsOf = (node: RenderNode): readonly RenderNode[] => node.content ?? [node];

function paintsOf(node: RenderNode): Paint[] {
  return node.stroke ? [...(node.fills ?? []), ...node.stroke.paints] : (node.fills ?? []);
}

/** Like `intersectsRect`, but a line without height still counts. */
function touches(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
  );
}

export function toSkMatrix([a, b, c, d, e, f]: Matrix): number[] {
  return [a, c, e, b, d, f, 0, 0, 1];
}

export function makePath(ck: any, data: PathData, transform: Matrix = identityMatrix()): any {
  const [a, b, c, d, e, f] = transform;
  const builder = new ck.PathBuilder();
  for (const { command, values } of data.commands) {
    const at: number[] = [];
    for (let index = 0; index < values.length; index += 2) {
      const [x, y] = [values[index]!, values[index + 1]!];
      at.push(a * x + c * y + e, b * x + d * y + f);
    }
    if (command === 'M') builder.moveTo(at[0], at[1]);
    else if (command === 'L') builder.lineTo(at[0], at[1]);
    else if (command === 'Q') builder.quadTo(at[0], at[1], at[2], at[3]);
    else if (command === 'C') builder.cubicTo(at[0], at[1], at[2], at[3], at[4], at[5]);
    else builder.close();
  }
  if (data.windingRule === 'EVENODD') builder.setFillType(ck.FillType.EvenOdd);
  return builder.detachAndDelete();
}
