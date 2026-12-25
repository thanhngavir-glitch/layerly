import type { CameraState } from '@design-studio/editor-engine';
import type { PsdManifest, PsdNode, PsdPicture } from '@design-studio/psd-io';
import { drawNodes, toImage, withPaint } from '@design-studio/psd-render';

export type StageView = { width: number; height: number; pixelRatio: number };
export type Checker = { light: number[]; dark: number[] };

/** Larger documents are put together at a lower resolution, which is only for looking at. */
const MOST_PIXELS = 48_000_000;
const TEXTURE_MEMORY = 512 * 1024 * 1024;
/** The side of a square behind transparent pixels, on the screen. */
const CHECKER_SIZE = 8;

/**
 * Draws a document on a canvas of the page. All layers are put together once into a picture of
 * the document. Moving around only draws that picture again.
 */
export class StagePainter {
  private context: any;
  private surface: any;
  private surfaceSize = '';
  private sheet: any;
  private sheetScale = 1;
  private layers: any;
  private readonly images = new Map<string, any>();
  private readonly checkerTile: any;

  constructor(
    private readonly ck: any,
    private readonly target: HTMLCanvasElement,
    private readonly document: Pick<PsdManifest, 'width' | 'height'>,
    private readonly bitmapOf: (hash: string) => ImageBitmap | undefined,
    checker: Checker,
    private readonly onRestored: () => void,
  ) {
    const { light, dark } = checker;
    const data = new Uint8ClampedArray([...light, ...dark, ...dark, ...light]);
    this.checkerTile = toImage(ck, { width: 2, height: 2, data });
    this.connect();
    target.addEventListener('webglcontextlost', this.onLost);
    target.addEventListener('webglcontextrestored', this.onFound);
  }

  /** Puts the layers together again. Pictures that are not there yet are left out. */
  compose(nodes: readonly PsdNode[], isVisible: (node: PsdNode) => boolean): void {
    if (!this.context || !this.prepareSheet()) return;
    const { ck, sheetScale } = this;
    const canvas = this.sheet.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    canvas.save();
    canvas.scale(sheetScale, sheetScale);
    drawNodes(ck, canvas, nodes, {
      isVisible,
      image: (picture) => this.imageOf(picture),
      isSmooth: sheetScale < 1,
    });
    canvas.restore();
    this.sheet.flush();
    this.layers?.delete();
    this.layers = this.withMipmaps(this.sheet.makeImageSnapshot());
  }

  /** Leaves the canvas empty until layers were put together. Returns whether it shows them. */
  paint(camera: CameraState, view: StageView): boolean {
    if (!this.prepareSurface(view)) return false;
    const { ck, document, layers } = this;
    const canvas = this.surface.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    if (!layers) {
      this.surface.flush();
      return false;
    }
    canvas.save();
    const zoom = camera.zoom * view.pixelRatio;
    canvas.scale(zoom, zoom);
    canvas.translate(-camera.x, -camera.y);
    const page = ck.XYWHRect(0, 0, document.width, document.height);
    this.paintChecker(canvas, page, CHECKER_SIZE / camera.zoom);
    const { FilterMode, MipmapMode } = ck;
    // Enlarged pixels stay square, so that one can see where a layer ends.
    const isEnlarged = zoom * document.width >= layers.width();
    canvas.drawImageRectOptions(
      layers,
      ck.XYWHRect(0, 0, layers.width(), layers.height()),
      page,
      isEnlarged ? FilterMode.Nearest : FilterMode.Linear,
      isEnlarged ? MipmapMode.None : MipmapMode.Linear,
      null,
    );
    canvas.restore();
    this.surface.flush();
    return true;
  }

  dispose(): void {
    this.target.removeEventListener('webglcontextlost', this.onLost);
    this.target.removeEventListener('webglcontextrestored', this.onFound);
    this.forget();
    this.checkerTile.delete();
    this.surface?.delete();
    this.context?.delete();
    this.surface = this.context = undefined;
  }

  private paintChecker(canvas: any, page: any, size: number): void {
    const { ck } = this;
    const { TileMode, FilterMode, MipmapMode, Matrix } = ck;
    const shader = this.checkerTile.makeShaderOptions(
      TileMode.Repeat,
      TileMode.Repeat,
      FilterMode.Nearest,
      MipmapMode.None,
      Matrix.scaled(size, size),
    );
    withPaint(ck, {}, (paint) => {
      paint.setShader(shader);
      canvas.drawRect(page, paint);
    });
    shader.delete();
  }

  /** The texture is made when it is drawn, and again when the graphics memory was needed. */
  private textureImage(source: ImageBitmap): any {
    const { ColorType, AlphaType, ColorSpace } = this.ck;
    const info = {
      width: source.width,
      height: source.height,
      colorType: ColorType.RGBA_8888,
      alphaType: AlphaType.Premul,
      colorSpace: ColorSpace.SRGB,
    };
    return this.ck.MakeLazyImageFromTextureSource(source, info, true);
  }

  private imageOf({ hash }: PsdPicture): any | undefined {
    let image = this.images.get(hash);
    const bitmap = image ? undefined : this.bitmapOf(hash);
    if (bitmap) {
      image = this.textureImage(bitmap);
      this.images.set(hash, image);
    }
    return image;
  }

  private withMipmaps(image: any): any {
    const copy = image.makeCopyWithDefaultMipmaps();
    if (!copy) return image;
    image.delete();
    return copy;
  }

  private prepareSheet(): boolean {
    if (this.sheet) return true;
    const { width, height } = this.document;
    const gl = this.target.getContext('webgl2') ?? this.target.getContext('webgl');
    const largest = Number(gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? 4096);
    this.sheetScale = Math.min(
      1,
      largest / Math.max(width, height),
      Math.sqrt(MOST_PIXELS / (width * height)),
    );
    this.sheet = this.ck.MakeRenderTarget(
      this.context,
      Math.max(1, Math.floor(width * this.sheetScale)),
      Math.max(1, Math.floor(height * this.sheetScale)),
    );
    return Boolean(this.sheet);
  }

  private prepareSurface({ width, height, pixelRatio }: StageView): boolean {
    if (!this.context) return false;
    const [across, down] = [width, height].map((side) =>
      Math.max(1, Math.round(side * pixelRatio)),
    ) as [number, number];
    const size = `${across}x${down}`;
    if (this.surface && size === this.surfaceSize) return true;
    this.surface?.delete();
    this.target.width = across;
    this.target.height = down;
    this.surface = this.ck.MakeOnScreenGLSurface(
      this.context,
      across,
      down,
      this.ck.ColorSpace.SRGB,
    );
    this.surfaceSize = size;
    return Boolean(this.surface);
  }

  private connect(): void {
    const handle = this.ck.GetWebGLContext(this.target);
    this.context = handle ? this.ck.MakeWebGLContext(handle) : undefined;
    if (!this.context) throw new Error('WebGL is not available, so the canvas cannot be drawn');
    this.context.setResourceCacheLimitBytes(TEXTURE_MEMORY);
  }

  /** Everything that lives in the graphics memory. */
  private forget(): void {
    for (const image of this.images.values()) image.delete();
    this.images.clear();
    this.layers?.delete();
    this.sheet?.delete();
    this.layers = this.sheet = undefined;
  }

  private readonly onLost = (event: Event): void => {
    // The browser only gives a context back when the page asks for it by cancelling this event.
    event.preventDefault();
    this.forget();
    this.surface = this.context = undefined;
    this.surfaceSize = '';
  };

  private readonly onFound = (): void => {
    this.connect();
    this.onRestored();
  };
}
