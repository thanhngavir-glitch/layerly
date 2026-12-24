// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./canvaskit-wasm.d.ts" />
import RBush from 'rbush';
import CanvasKitInit from './canvaskit-init.js';
import type { Renderer, SceneDiff, Viewport, OverlayItem, SnapshotRequest, FrameStats, RenderNode } from '@design-studio/renderer-api';

type IndexedNode = RenderNode & { minX: number; minY: number; maxX: number; maxY: number };
type Tile = { key: string; picture: any };
export type CanvasKitLoader = (options: { locateFile: (file: string) => string }) => Promise<any>;

export class CanvasKitRenderer implements Renderer {
  private target?: HTMLCanvasElement | OffscreenCanvas;
  private canvasKit: any;
  private surface: any;
  private viewport: Viewport = { x: 0, y: 0, zoom: 1, width: 1, height: 1 };
  private overlay: OverlayItem[] = [];
  private nodes = new Map<string, RenderNode>();
  private indexedNodes = new Map<string, IndexedNode>();
  private index = new RBush<IndexedNode>();
  private pictures = new Map<string, any>();
  private sharedPictures = new Map<string, any>();
  private tiles = new Map<string, Tile>();
  private readonly tileSize = 512;
  private lastViewportKey = '';
  private stableViewportFrames = 0;

  async init(target: HTMLCanvasElement | OffscreenCanvas, opts: { colorSpace: 'srgb' | 'display-p3' }): Promise<void> {
    this.target = target;
    this.canvasKit = await (CanvasKitInit as unknown as CanvasKitLoader)({ locateFile: () => new URL('../assets/canvaskit.wasm', import.meta.url).toString() });
    const colorSpace = opts.colorSpace === 'display-p3' ? this.canvasKit.ColorSpace.DISPLAY_P3 : this.canvasKit.ColorSpace.SRGB;
    this.surface = this.canvasKit.MakeWebGLCanvasSurface(target, colorSpace);
    if (!this.surface) throw new Error('CanvasKit WebGL2 surface could not be created');
  }

  applySceneDiff(diff: SceneDiff): void {
    if (diff.upsert.length || diff.remove.length) {
      this.sharedPictures.forEach(picture => picture.delete?.());
      this.sharedPictures.clear();
      this.pictures.clear();
    }
    for (const id of diff.remove) {
      const indexed = this.indexedNodes.get(id);
      if (indexed) this.index.remove(indexed);
      this.indexedNodes.delete(id);
      this.nodes.delete(id);
      this.pictures.delete(id);
    }
    for (const node of diff.upsert) {
      const previous = this.indexedNodes.get(node.id);
      if (previous) this.index.remove(previous);
      const indexed = this.toIndexedNode(node);
      this.nodes.set(node.id, node);
      this.indexedNodes.set(node.id, indexed);
      this.index.insert(indexed);
      this.pictures.delete(node.id);
    }
    for (const tile of this.tiles.values()) tile.picture.delete?.();
    this.tiles.clear();
    this.stableViewportFrames = 0;
  }

  setViewport(viewport: Viewport): void {
    const key = JSON.stringify(viewport);
    this.stableViewportFrames = key === this.lastViewportKey ? this.stableViewportFrames + 1 : 0;
    this.lastViewportKey = key;
    this.viewport = viewport;
  }
  setOverlay(items: OverlayItem[]): void { this.overlay = items; }

  render(): FrameStats {
    const started = performance.now();
    const view = { x: this.viewport.x, y: this.viewport.y, width: this.viewport.width / this.viewport.zoom, height: this.viewport.height / this.viewport.zoom };
    const visible = this.index.search({ minX: view.x, minY: view.y, maxX: view.x + view.width, maxY: view.y + view.height });
    if (!this.surface) return { frameMs: performance.now() - started, visibleNodes: visible.length, culledNodes: this.nodes.size - visible.length };
    const canvas = this.surface.getCanvas();
    canvas.clear(this.canvasKit.TRANSPARENT);
    const groups = new Map<string, IndexedNode[]>();
    for (const item of visible) {
      const tileX = Math.floor(item.minX / this.tileSize);
      const tileY = Math.floor(item.minY / this.tileSize);
      const key = `${tileX}:${tileY}`;
      const group = groups.get(key) ?? [];
      group.push(item);
      groups.set(key, group);
    }
    canvas.save();
    canvas.translate(-this.viewport.x, -this.viewport.y);
    canvas.scale(this.viewport.zoom, this.viewport.zoom);
    const detail = this.viewport.zoom >= 0.2 && (this.nodes.size < 2_000 || this.stableViewportFrames > 0);
    for (const [key, items] of groups) {
      const cacheKey = `${key}:${detail ? 'detail' : 'coarse'}`;
      let tile = this.tiles.get(cacheKey);
      if (!tile) {
        const [tileX = 0, tileY = 0] = key.split(':').map(Number);
        const recorder = new this.canvasKit.PictureRecorder();
        const tileCanvas = recorder.beginRecording(this.canvasKit.LTRBRect(tileX * this.tileSize, tileY * this.tileSize, (tileX + 1) * this.tileSize, (tileY + 1) * this.tileSize));
        for (const item of items) {
          if (detail) this.drawNode(tileCanvas, item);
          else this.drawCoarseNode(tileCanvas, item);
        }
        tile = { key: cacheKey, picture: recorder.finishRecordingAsPicture() };
        this.tiles.set(cacheKey, tile);
      }
      canvas.drawPicture(tile.picture);
    }
    canvas.restore();
    this.drawOverlay(canvas);
    this.surface.flush();
    return { frameMs: performance.now() - started, visibleNodes: visible.length, culledNodes: this.nodes.size - visible.length };
  }

  async snapshot(req: SnapshotRequest): Promise<Uint8Array> {
    if (!this.surface) return new Uint8Array();
    this.render();
    const image = this.surface.makeImageSnapshot();
    const encoded = image.encodeToBytes(req.format === 'jpeg' ? this.canvasKit.ImageFormat.JPEG : this.canvasKit.ImageFormat.PNG, 100);
    return encoded ? new Uint8Array(encoded) : new Uint8Array();
  }

  dispose(): void {
    this.sharedPictures.forEach(picture => picture.delete?.());
    this.tiles.forEach(tile => tile.picture.delete?.());
    this.pictures.clear();
    this.sharedPictures.clear();
    this.tiles.clear();
    this.nodes.clear();
    this.indexedNodes.clear();
    this.index.clear();
    this.surface?.dispose?.();
    this.surface = undefined;
  }

  private toIndexedNode(node: RenderNode): IndexedNode {
    return { ...node, minX: node.bounds.x, minY: node.bounds.y, maxX: node.bounds.x + node.bounds.width, maxY: node.bounds.y + node.bounds.height };
  }

  private drawNode(canvas: any, node: RenderNode): void {
    const ck = this.canvasKit;
    const pictureKey = JSON.stringify({ path: node.path, fills: node.fills, stroke: node.stroke, opacity: node.opacity, width: node.bounds.width, height: node.bounds.height });
    let picture = this.pictures.get(node.id) ?? this.sharedPictures.get(pictureKey);
    if (!picture) {
      const recorder = new ck.PictureRecorder();
      const pictureCanvas = recorder.beginRecording(ck.LTRBRect(0, 0, node.bounds.width, node.bounds.height));
      pictureCanvas.save();
      if (node.clipPath) pictureCanvas.clipPath(this.makePath(node.clipPath), ck.ClipOp.Intersect, true);
      const path = node.path ? this.makePath(node.path) : undefined;
      if (path) {
        for (const fill of node.fills ?? []) {
          const paint = new ck.Paint();
          paint.setAntiAlias(true);
          paint.setColor(ck.Color4f(fill.color[0], fill.color[1], fill.color[2], (fill.color[3] ?? 1) * (fill.opacity ?? 1) * (node.opacity ?? 1)));
          paint.setStyle(ck.PaintStyle.Fill);
          pictureCanvas.drawPath(path, paint);
          paint.delete();
        }
        if (node.stroke) {
          const paint = new ck.Paint();
          paint.setAntiAlias(true);
          paint.setColor(ck.Color4f(node.stroke.paint.color[0], node.stroke.paint.color[1], node.stroke.paint.color[2], (node.stroke.paint.color[3] ?? 1) * (node.stroke.paint.opacity ?? 1) * (node.opacity ?? 1)));
          paint.setStyle(ck.PaintStyle.Stroke);
          paint.setStrokeWidth(node.stroke.width);
          pictureCanvas.drawPath(path, paint);
          paint.delete();
        }
        path.delete();
      }
      pictureCanvas.restore();
      picture = recorder.finishRecordingAsPicture();
      this.sharedPictures.set(pictureKey, picture);
    }
    this.pictures.set(node.id, picture);
    canvas.save();
    if (node.clipPath && node.clipTransform) {
      const clip = this.makePath(node.clipPath);
      canvas.concat(node.clipTransform);
      canvas.clipPath(clip, ck.ClipOp.Intersect, true);
      clip.delete();
    }
    canvas.concat(node.transform);
    canvas.drawPicture(picture);
    canvas.restore();
  }

  private drawCoarseNode(canvas: any, node: RenderNode): void {
    const paint = new this.canvasKit.Paint();
    paint.setAntiAlias(false);
    const fill = node.fills?.[0];
    if (fill) {
      paint.setColor(this.canvasKit.Color4f(fill.color[0], fill.color[1], fill.color[2], fill.color[3] ?? 1));
      paint.setStyle(this.canvasKit.PaintStyle.Fill);
      canvas.save();
      if (node.clipPath && node.clipTransform) {
        const clip = this.makePath(node.clipPath);
        canvas.concat(node.clipTransform);
        canvas.clipPath(clip, this.canvasKit.ClipOp.Intersect, true);
        clip.delete();
      }
      canvas.concat(node.transform);
      canvas.drawRect(this.canvasKit.LTRBRect(0, 0, node.bounds.width, node.bounds.height), paint);
      canvas.restore();
    }
    paint.delete();
  }

  private makePath(pathData: NonNullable<RenderNode['path']>): any {
    const builder = new this.canvasKit.PathBuilder();
    for (const command of pathData.commands) {
      if (command.command === 'M') builder.moveTo(command.values[0], command.values[1]);
      else if (command.command === 'L') builder.lineTo(command.values[0], command.values[1]);
      else if (command.command === 'C') builder.cubicTo(...command.values as [number, number, number, number, number, number]);
      else if (command.command === 'Q') builder.quadTo(...command.values as [number, number, number, number]);
      else builder.close();
    }
    return builder.detachAndDelete();
  }

  private drawOverlay(canvas: any): void {
    const ck = this.canvasKit;
    for (const item of this.overlay) {
      if (!item.bounds) continue;
      const paint = new ck.Paint();
      paint.setAntiAlias(true);
      const color = item.color ?? [0.1, 0.45, 1, 1];
      paint.setColor(ck.Color4f(color[0], color[1], color[2], color[3]));
      paint.setStyle(item.kind === 'handle' ? ck.PaintStyle.Fill : ck.PaintStyle.Stroke);
      paint.setStrokeWidth(item.kind === 'selection' ? 2 : 1);
      const rect = ck.LTRBRect(item.bounds.x, item.bounds.y, item.bounds.x + item.bounds.width, item.bounds.y + item.bounds.height);
      if (item.kind === 'handle') canvas.drawCircle(item.bounds.x + item.bounds.width / 2, item.bounds.y + item.bounds.height / 2, Math.max(item.bounds.width, item.bounds.height) / 2, paint);
      else canvas.drawRect(rect, paint);
      paint.delete();
    }
  }
}

export function rectToIndex(node: RenderNode): IndexedNode {
  return { ...node, minX: node.bounds.x, minY: node.bounds.y, maxX: node.bounds.x + node.bounds.width, maxY: node.bounds.y + node.bounds.height };
}
