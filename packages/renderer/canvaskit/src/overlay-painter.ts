import type { OverlayItem, Rgba } from '@design-studio/renderer-api';
import type { Point } from '@design-studio/geometry';
import { LabelPainter, type LabelFonts } from './label-painter.js';
import { makePath } from './scene-painter.js';

type Item<K extends OverlayItem['kind']> = Extract<OverlayItem, { kind: K }>;
const LABEL_HEIGHT = 16;
const WHITE: Rgba = [1, 1, 1, 1];
const CURSOR_SHAPE: [number, number][] = [
  [1, 1],
  [6.2, 15.6],
  [8.6, 9.2],
  [15, 6.6],
];

/** Paints selection boxes, handles, names and other people's cursors above the document. */
export class OverlayPainter {
  readonly labels: LabelPainter;
  private readonly fill: any;
  private readonly line: any;
  private pixelRatio = 1;

  constructor(
    private readonly ck: any,
    fonts: LabelFonts,
  ) {
    this.labels = new LabelPainter(ck, fonts);
    this.fill = new ck.Paint();
    this.fill.setAntiAlias(true);
    this.line = new ck.Paint();
    this.line.setAntiAlias(true);
    this.line.setStyle(ck.PaintStyle.Stroke);
  }

  paint(canvas: any, items: readonly OverlayItem[], pixelRatio: number): void {
    this.pixelRatio = pixelRatio;
    canvas.save();
    canvas.scale(pixelRatio, pixelRatio);
    for (const item of items) {
      if (item.kind === 'outline') this.outline(canvas, item);
      else if (item.kind === 'path') this.path(canvas, item);
      else if (item.kind === 'handle') this.handle(canvas, item);
      else if (item.kind === 'label') this.label(canvas, item);
      else this.cursor(canvas, item);
    }
    canvas.restore();
  }

  dispose(): void {
    this.labels.dispose();
    this.fill.delete();
    this.line.delete();
  }

  private outline(canvas: any, item: Item<'outline'>): void {
    const width = item.width ?? 1;
    const points = isUpright(item.points)
      ? item.points.map((point) => this.snap(point, width))
      : item.points;
    if (points.length === 0) return;
    const path = this.polygon(points, item.closed ?? true);
    if (item.fill) {
      this.fill.setColor(this.ck.Color4f(...item.fill));
      canvas.drawPath(path, this.fill);
    }
    this.line.setStrokeWidth(width);
    this.line.setColor(this.ck.Color4f(...item.color));
    canvas.drawPath(path, this.line);
    path.delete();
  }

  private path(canvas: any, item: Item<'path'>): void {
    const path = makePath(this.ck, item.path, item.transform);
    if (item.fill) {
      this.fill.setColor(this.ck.Color4f(...item.fill));
      canvas.drawPath(path, this.fill);
    }
    this.line.setStrokeWidth(item.width ?? 1);
    this.line.setColor(this.ck.Color4f(...item.color));
    canvas.drawPath(path, this.line);
    path.delete();
  }

  private handle(canvas: any, item: Item<'handle'>): void {
    const half = item.size / 2;
    canvas.save();
    const center = item.angle ? item.center : this.snap(item.center, 1);
    canvas.translate(center.x, center.y);
    if (item.angle) canvas.rotate(item.angle, 0, 0);
    this.fill.setColor(this.ck.Color4f(...(item.fill ?? WHITE)));
    this.line.setColor(this.ck.Color4f(...item.color));
    this.line.setStrokeWidth(1);
    if (item.round) {
      canvas.drawCircle(0, 0, half, this.fill);
      canvas.drawCircle(0, 0, half - 0.5, this.line);
    } else {
      canvas.drawRect4f(-half, -half, half, half, this.fill);
      canvas.drawRect4f(-half + 0.5, -half + 0.5, half - 0.5, half - 0.5, this.line);
    }
    canvas.restore();
  }

  private label(canvas: any, item: Item<'label'>): void {
    const padding = item.padding ?? 0;
    const bold = item.bold ?? false;
    const text = item.maxWidth ? this.labels.fit(item.text, item.maxWidth, bold) : item.text;
    if (!text) return;
    const width = this.labels.measure(text, bold) + padding * 2;
    const height = item.background ? LABEL_HEIGHT + 2 : LABEL_HEIGHT;
    canvas.save();
    canvas.translate(item.position.x, item.position.y);
    if (item.angle) canvas.rotate(item.angle, 0, 0);
    const left = item.align === 'center' ? -width / 2 : 0;
    if (item.background) {
      const radius = item.radius ?? 3;
      this.fill.setColor(this.ck.Color4f(...item.background));
      canvas.drawRRect(
        this.ck.RRectXY(this.ck.XYWHRect(left, 0, width, height), radius, radius),
        this.fill,
      );
    }
    this.labels.draw(canvas, text, left + padding, height / 2, item.color, bold, this.pixelRatio);
    canvas.restore();
  }

  private cursor(canvas: any, item: Item<'cursor'>): void {
    canvas.save();
    canvas.translate(item.position.x, item.position.y);
    const arrow = this.polygon(CURSOR_SHAPE.map(([x, y]) => ({ x, y })), true);
    this.line.setStrokeJoin(this.ck.StrokeJoin.Round);
    this.line.setStrokeWidth(3);
    this.line.setColor(this.ck.Color4f(...WHITE));
    canvas.drawPath(arrow, this.line);
    this.fill.setColor(this.ck.Color4f(...item.color));
    canvas.drawPath(arrow, this.fill);
    this.line.setStrokeJoin(this.ck.StrokeJoin.Miter);
    arrow.delete();
    const width = this.labels.measure(item.label, true) + 14;
    // left, top, right, bottom, then the x and y radius of each corner.
    canvas.drawRRect(
      Float32Array.of(14, 16, 14 + width, 36, 3, 3, 10, 10, 10, 10, 10, 10),
      this.fill,
    );
    this.labels.draw(canvas, item.label, 21, 26, item.textColor, true, this.pixelRatio);
    canvas.restore();
  }

  private polygon(points: Point[], closed: boolean): any {
    const builder = new this.ck.PathBuilder();
    points.forEach(({ x, y }, index) =>
      index === 0 ? builder.moveTo(x, y) : builder.lineTo(x, y),
    );
    if (closed) builder.close();
    return builder.detachAndDelete();
  }

  /** Moves a point to where a line of this width covers whole device pixels. */
  private snap(point: Point, width: number): Point {
    const ratio = this.pixelRatio;
    const offset = Math.round(width * ratio) % 2 ? 0.5 : 0;
    return {
      x: (Math.round(point.x * ratio) + offset) / ratio,
      y: (Math.round(point.y * ratio) + offset) / ratio,
    };
  }
}

function isUpright(points: Point[]): boolean {
  return points.every((point, index) => {
    const next = points[(index + 1) % points.length]!;
    return Math.abs(point.x - next.x) < 0.01 || Math.abs(point.y - next.y) < 0.01;
  });
}
