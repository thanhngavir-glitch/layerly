// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./canvaskit-wasm.d.ts" />
import CanvasKitInit from './canvaskit-init.js';
import type {
  ColorSpace,
  FrameStats,
  ImageRequest,
  OverlayItem,
  PictureAlpha,
  Renderer,
  RenderNode,
  SceneDiff,
  SnapshotRequest,
  Viewport,
} from '@design-studio/renderer-api';
import { outsetRect } from '@design-studio/geometry';
import type { LabelFonts } from './label-painter.js';
import { OverlayPainter } from './overlay-painter.js';
import type { FontOptions } from './font-library.js';
import { ParagraphShaper } from './text-shaper.js';
import { PictureLibrary, type PictureLoader } from './picture-library.js';
import { ScenePainter } from './scene-painter.js';

export * from './bundled-fonts.js';
export { ScenePainter } from './scene-painter.js';
export { PictureLibrary, type LoadedPicture, type PictureLoader } from './picture-library.js';
export { ParagraphShaper, type GlyphPicture } from './text-shaper.js';
export type { FontOptions, FontSource } from './font-library.js';
export { OverlayPainter } from './overlay-painter.js';

export type RendererOptions = {
  /** Font files for labels, one per script. Without them labels use the browser's fonts. */
  fonts?: { regular: string[]; bold: string[] };
  /** Fonts for texts in the document. Without them texts are not drawn. */
  documentFonts?: FontOptions;
  /** Called when a font arrived, after which texts may have another size. */
  onFontsChanged?: () => void;
  /** Finds a stored picture by its hash. Without it, image fills stay grey. */
  loadPicture?: PictureLoader;
  /** Called when a picture arrived, after which the page looks different. */
  onPictureLoaded?: () => void;
  /** Called when the canvas was lost and has to be rendered again. */
  onInvalidated?: () => void;
};

let canvasKit: Promise<any> | undefined;
export function loadCanvasKit(): Promise<any> {
  canvasKit ??= CanvasKitInit({
    locateFile: () => new URL('../assets/canvaskit.wasm', import.meta.url).toString(),
  });
  return canvasKit;
}

async function readFile(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} is not available (${response.status})`);
  return response.arrayBuffer();
}

const SNAPSHOT_MARGIN = 0.06;
/** What graphics memory and picture formats allow. */
const MAX_IMAGE_SIDE = 16_384;
const MAX_IMAGE_PIXELS = 120_000_000;

/** The size of a layer in a file. A sliver that is only there because of rounding is cut off. */
export function imageSize({ area, scale }: Pick<ImageRequest, 'area' | 'scale'>): {
  width: number;
  height: number;
} {
  const pixels = (length: number) => Math.max(1, Math.ceil(length * scale - 0.01));
  return { width: pixels(area.width), height: pixels(area.height) };
}

/** Draws layers without a screen, as a PNG file. */
export function drawImage(
  ck: any,
  { nodes, area, scale, opaque }: ImageRequest,
  pictures?: PictureLibrary,
  paragraphs?: ParagraphShaper,
): Uint8Array {
  const { width, height } = imageSize({ area, scale });
  if (Math.max(width, height) > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS)
    throw new RangeError(`An image of ${width} × ${height} pixels is too large.`);
  const surface = ck.MakeSurface(width, height);
  if (!surface) throw new RangeError('There is not enough memory for an image of this size.');
  const painter = new ScenePainter(ck, pictures, paragraphs);
  painter.apply({ upsert: nodes, remove: [], order: nodes.map(({ id }) => id) });
  const canvas = surface.getCanvas();
  canvas.clear(opaque ? ck.WHITE : ck.TRANSPARENT);
  painter.paint(canvas, {
    x: area.x,
    y: area.y,
    zoom: scale,
    width,
    height,
  });
  surface.flush();
  const image = surface.makeImageSnapshot();
  const bytes = image.encodeToBytes(ck.ImageFormat.PNG, 100) as Uint8Array | null;
  image.delete();
  surface.dispose();
  painter.dispose();
  if (!bytes) throw new RangeError('There is not enough memory for an image of this size.');
  return new Uint8Array(bytes);
}

export class CanvasKitRenderer implements Renderer {
  private target?: HTMLCanvasElement | OffscreenCanvas;
  private ck: any;
  private context: any;
  private surface: any;
  private surfaceSize = '';
  private colorSpace: ColorSpace = 'srgb';
  private viewport: Viewport = { x: 0, y: 0, zoom: 1, width: 1, height: 1 };
  private overlay: OverlayItem[] = [];
  private scene?: ScenePainter;
  private pictures?: PictureLibrary;
  private paragraphs?: ParagraphShaper;
  private overlayPainter?: OverlayPainter;
  private disposed = false;

  constructor(private readonly options: RendererOptions = {}) {}

  async init(
    target: HTMLCanvasElement | OffscreenCanvas,
    opts: { colorSpace: ColorSpace },
  ): Promise<void> {
    const [ck, fonts] = await Promise.all([loadCanvasKit(), this.loadFonts()]);
    if (this.disposed) return;
    this.ck = ck;
    this.target = target;
    this.colorSpace = opts.colorSpace;
    if (this.options.loadPicture)
      this.pictures = new PictureLibrary(ck, this.options.loadPicture, (hash) => {
        this.scene?.pictureChanged(hash);
        this.pictures?.trim(this.scene?.pictureHashes() ?? new Set());
        this.options.onPictureLoaded?.();
      });
    if (this.options.documentFonts)
      this.paragraphs = new ParagraphShaper(ck, this.options.documentFonts, readFile, () => {
        this.scene?.fontsChanged();
        this.options.onFontsChanged?.();
      });
    this.scene = new ScenePainter(ck, this.pictures, this.paragraphs);
    // Texts are drawn with this font until their own has arrived.
    await this.paragraphs?.loadDefault();
    if (this.disposed) return;
    this.overlayPainter = new OverlayPainter(ck, fonts);
    this.connect();
    target.addEventListener('webglcontextlost', this.onContextLost);
    target.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  /** Available once `init` has finished. */
  get text(): ParagraphShaper | undefined {
    return this.paragraphs;
  }

  /** Where a picture can be seen. Nothing until it has arrived. */
  alphaOf(hash: string): PictureAlpha | undefined {
    return this.pictures?.alphaOf(hash);
  }

  applySceneDiff(diff: SceneDiff): void {
    this.scene?.apply(diff);
  }

  setViewport(viewport: Viewport): void {
    this.viewport = viewport;
  }

  setOverlay(items: OverlayItem[]): void {
    this.overlay = items;
  }

  measureLabel(text: string): number {
    return this.overlayPainter?.labels.measure(text) ?? 0;
  }

  render(): FrameStats {
    const started = performance.now();
    const total = this.scene?.size ?? 0;
    if (!this.prepareSurface()) return { frameMs: 0, visibleNodes: 0, culledNodes: total };
    const canvas = this.surface.getCanvas();
    canvas.clear(this.ck.TRANSPARENT);
    const visibleNodes = this.scene!.paint(canvas, this.viewport);
    this.overlayPainter!.paint(canvas, this.overlay, this.viewport.pixelRatio ?? 1);
    this.surface.flush();
    return {
      frameMs: performance.now() - started,
      visibleNodes,
      culledNodes: total - visibleNodes,
    };
  }

  /** Draws everything on the page, fitted into the requested size. */
  async snapshot(req: SnapshotRequest): Promise<Uint8Array> {
    if (!this.scene) return new Uint8Array();
    const { pictures, paragraphs } = this;
    const waiting = [
      pictures?.ready(this.scene.pictureHashes()),
      ...this.scene
        .textBlocks()
        .map((block) => (paragraphs?.isReady(block) ? undefined : paragraphs?.prepare(block))),
    ].filter((work) => !!work);
    // A page that is about to close has no time for this, so do not even pause without a reason.
    if (waiting.length > 0) await Promise.all(waiting);
    if (!this.scene) return new Uint8Array();
    const pixelRatio = req.scale ?? 1;
    const surface = this.ck.MakeSurface(req.width * pixelRatio, req.height * pixelRatio);
    if (!surface) return new Uint8Array();
    // An empty page gives a transparent picture.
    const content = this.scene.contentBounds() ?? { x: 0, y: 0, width: 1, height: 1 };
    const margin = Math.max(content.width, content.height) * SNAPSHOT_MARGIN;
    const area = outsetRect(content, Math.max(1, margin));
    const zoom = Math.min(req.width / area.width, req.height / area.height);
    const canvas = surface.getCanvas();
    canvas.clear(this.ck.TRANSPARENT);
    this.scene.paint(canvas, {
      x: area.x - (req.width / zoom - area.width) / 2,
      y: area.y - (req.height / zoom - area.height) / 2,
      zoom,
      width: req.width,
      height: req.height,
      pixelRatio,
    });
    surface.flush();
    const image = surface.makeImageSnapshot();
    const format =
      req.format === 'jpeg' ? this.ck.ImageFormat.JPEG : this.ck.ImageFormat.PNG;
    const bytes = image.encodeToBytes(format, 90);
    image.delete();
    surface.dispose();
    return bytes ? new Uint8Array(bytes) : new Uint8Array();
  }

  /** Waits for the pictures and fonts of these layers. Tells whether a picture is missing. */
  async prepare(nodes: readonly RenderNode[]): Promise<{ missingPictures: boolean }> {
    const hashes = new Set<string>();
    for (const { fills = [], stroke } of nodes)
      for (const { image } of [...fills, ...(stroke?.paints ?? [])]) if (image) hashes.add(image.hash);
    const { pictures, paragraphs } = this;
    await pictures?.ready(hashes);
    for (const { text } of nodes) {
      // Preparing a text can show that it needs yet another font, for example for emoji.
      for (let round = 0; text && paragraphs && !paragraphs.isReady(text) && round < 3; round += 1)
        await paragraphs.prepare(text);
    }
    return { missingPictures: [...hashes].some((hash) => !pictures?.get(hash)) };
  }

  /** Draws layers on their own, as a PNG file. */
  drawImage(request: ImageRequest): Uint8Array {
    return drawImage(this.ck, request, this.pictures, this.paragraphs);
  }

  dispose(): void {
    this.disposed = true;
    this.target?.removeEventListener('webglcontextlost', this.onContextLost);
    this.target?.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.scene?.dispose();
    this.pictures?.dispose();
    this.paragraphs?.dispose();
    this.overlayPainter?.dispose();
    this.surface?.delete();
    this.context?.delete();
    this.scene = this.overlayPainter = this.surface = this.context = undefined;
  }

  private readonly onContextLost = (event: Event): void => {
    // The browser only restores a context when the page asks for it by cancelling this event.
    event.preventDefault();
    this.surface = this.context = undefined;
    this.surfaceSize = '';
  };

  private readonly onContextRestored = (): void => {
    this.connect();
    this.options.onInvalidated?.();
  };

  private connect(): void {
    const handle = this.ck.GetWebGLContext(this.target);
    this.context = handle ? this.ck.MakeWebGLContext(handle) : undefined;
    if (!this.context) throw new Error('WebGL is not available, so the canvas cannot be drawn');
  }

  /** The drawing buffer follows the size of the view in device pixels. */
  private prepareSurface(): boolean {
    if (!this.context || !this.target) return false;
    const { width, height, pixelRatio = 1 } = this.viewport;
    const pixelWidth = Math.max(1, Math.round(width * pixelRatio));
    const pixelHeight = Math.max(1, Math.round(height * pixelRatio));
    const size = `${pixelWidth}x${pixelHeight}`;
    if (this.surface && size === this.surfaceSize) return true;
    this.surface?.delete();
    this.target.width = pixelWidth;
    this.target.height = pixelHeight;
    const colorSpace =
      this.colorSpace === 'display-p3'
        ? this.ck.ColorSpace.DISPLAY_P3
        : this.ck.ColorSpace.SRGB;
    this.surface = this.ck.MakeOnScreenGLSurface(
      this.context,
      pixelWidth,
      pixelHeight,
      colorSpace,
    );
    this.surfaceSize = size;
    return Boolean(this.surface);
  }

  private async loadFonts(): Promise<LabelFonts> {
    const load = (urls: string[] = []) =>
      Promise.all(urls.map(readFile));
    const [regular, bold] = await Promise.all([
      load(this.options.fonts?.regular),
      load(this.options.fonts?.bold),
    ]);
    return { regular, bold };
  }
}
