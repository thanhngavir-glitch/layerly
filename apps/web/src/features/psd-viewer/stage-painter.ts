import type { CameraState } from '@design-studio/editor-engine';
import {
  intersectRect,
  unionRect,
  type PsdManifest,
  type PsdNode,
  type PsdPicture,
  type Rect,
} from '@design-studio/psd-io';
import {
  drawGroup,
  drawNodes,
  isolated,
  shownFrame,
  toImage,
  withPaint,
  type ComposeOptions,
} from '@design-studio/psd-render';
import { planStage, type StageStep } from './stage-plan.js';

export type StageView = { width: number; height: number; pixelRatio: number };
export type Checker = { light: number[]; dark: number[] };
/** What something else than the layers needs to draw itself on the stage. */
export type StageContext = {
  ck: any;
  canvas: any;
  /** Makes textures. It is another one after the size of the page has changed. */
  surface: any;
  /** Changes when the browser takes the graphics memory away, and all textures with it. */
  gpu: any;
  /** The part of the document that can be seen. */
  view: Rect;
};
/** Draws everything that lies at one place between the layers. */
export type DrawSlot = (key: string, context: StageContext) => void;

/** Layers that were put together, and where they belong. */
type Sheet = { image: any; frame: Rect };
type ReadyStep =
  | Exclude<StageStep, { kind: 'group' | 'layers' }>
  | ({ kind: 'sheet' } & Sheet)
  | { kind: 'group'; node: PsdNode; steps: ReadyStep[] };
const NO_SLOTS: ReadonlySet<string> = new Set();

/** Larger documents are put together at a lower resolution, which is only for looking at. */
const MOST_PIXELS = 48_000_000;
const TEXTURE_MEMORY = 512 * 1024 * 1024;
/** The side of a square behind transparent pixels, on the screen. */
const CHECKER_SIZE = 8;

/**
 * Draws a document on a canvas of the page. All layers are put together once into a picture of
 * the document. Moving around only draws that picture again. Where something lies between the
 * layers there are several of these pictures.
 */
export class StagePainter {
  private context: any;
  private surface: any;
  private surfaceSize = '';
  private sheet: any;
  private sheetScale = 1;
  private steps?: ReadyStep[];
  /** How many pixels of the document the pictures may still take. */
  private room = 0;
  private options?: ComposeOptions;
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

  /**
   * Puts the layers together again. Pictures that are not there yet are left out. `slots` are the
   * places between the layers where something else is drawn.
   */
  compose(
    nodes: readonly PsdNode[],
    isVisible: (node: PsdNode) => boolean,
    slots: ReadonlySet<string> = NO_SLOTS,
  ): void {
    if (!this.context || !this.prepareSheet()) return;
    this.options = { isVisible, image: (picture) => this.imageOf(picture) };
    this.forgetSteps();
    this.room = MOST_PIXELS;
    const [first, ...others] = planStage(nodes, isVisible, slots);
    // The first picture is that of the whole document, as it always was.
    const base = first?.kind === 'layers' ? first.nodes : [];
    const rest = first?.kind === 'layers' ? others : first ? [first, ...others] : [];
    const { width, height } = this.document;
    const whole = { x: 0, y: 0, width, height };
    const sheet = {
      image: this.drawSheet(this.sheet, base, whole, [this.sheetScale, this.sheetScale]),
      frame: whole,
    };
    this.steps = [{ kind: 'sheet', ...sheet }, ...this.prepare(rest)];
  }

  private prepare(steps: readonly StageStep[]): ReadyStep[] {
    return steps.flatMap((step): ReadyStep[] => {
      if (step.kind === 'group') return [{ ...step, steps: this.prepare(step.steps) }];
      if (step.kind !== 'layers') return [step];
      const { nodes } = step;
      const frame = this.frameOf(nodes);
      if (!frame) return [];
      const [width, height] = [frame.width, frame.height].map((side) =>
        Math.max(1, Math.ceil(side * this.sheetScale)),
      ) as [number, number];
      // Without room for one more picture, the layers are drawn one by one every time.
      const surface =
        width * height <= this.room && this.ck.MakeRenderTarget(this.context, width, height);
      if (!surface) return [{ kind: 'live', nodes }];
      this.room -= width * height;
      const scale = [width / frame.width, height / frame.height] as const;
      const image = this.drawSheet(surface, nodes, frame, scale);
      surface.delete();
      return [{ kind: 'sheet', image, frame }];
    });
  }

  /** The part of the document that these layers cover. */
  private frameOf(nodes: readonly PsdNode[]): Rect | undefined {
    const { isVisible } = this.options!;
    const { width, height } = this.document;
    const all = nodes
      .filter(isVisible)
      .reduce<
        Rect | undefined
      >((sum, node) => unionRect(sum, shownFrame(node, isVisible)), undefined);
    return all && intersectRect(all, { x: 0, y: 0, width, height });
  }

  private drawSheet(
    surface: any,
    nodes: readonly PsdNode[],
    frame: Rect,
    [across, down]: readonly [number, number],
  ): any {
    const { ck } = this;
    const canvas = surface.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    canvas.save();
    canvas.scale(across, down);
    canvas.translate(-frame.x, -frame.y);
    drawNodes(ck, canvas, nodes, { ...this.options!, isSmooth: across < 1 });
    canvas.restore();
    surface.flush();
    return this.withMipmaps(surface.makeImageSnapshot());
  }

  /** Leaves the canvas empty until layers were put together. Returns whether it shows them. */
  paint(camera: CameraState, view: StageView, drawSlot?: DrawSlot): boolean {
    if (!this.prepareSurface(view)) return false;
    const { ck, document, steps } = this;
    const canvas = this.surface.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    if (!steps) {
      this.surface.flush();
      return false;
    }
    canvas.save();
    const zoom = camera.zoom * view.pixelRatio;
    canvas.scale(zoom, zoom);
    canvas.translate(-camera.x, -camera.y);
    const page = ck.XYWHRect(0, 0, document.width, document.height);
    this.paintChecker(canvas, page, CHECKER_SIZE / camera.zoom);
    if (steps.length === 1) this.paintSteps(canvas, steps, zoom, () => {});
    else {
      const seen = {
        ...{ x: camera.x, y: camera.y },
        ...{ width: view.width / camera.zoom, height: view.height / camera.zoom },
      };
      const context = { ck, canvas, surface: this.surface, gpu: this.context, view: seen };
      canvas.clipRect(page, ck.ClipOp.Intersect, false);
      // Nothing mixes with the squares behind the document.
      isolated(ck, canvas, {}, () =>
        this.paintSteps(canvas, steps, zoom, (key) => drawSlot?.(key, context)),
      );
    }
    canvas.restore();
    this.surface.flush();
    return true;
  }

  private paintSteps(
    canvas: any,
    steps: readonly ReadyStep[],
    zoom: number,
    drawSlot: (key: string) => void,
  ): void {
    const { ck } = this;
    const options = { ...this.options!, isSmooth: zoom < 1 };
    for (const step of steps)
      if (step.kind === 'sheet') this.paintSheet(canvas, step, zoom);
      else if (step.kind === 'slot') drawSlot(step.key);
      else if (step.kind === 'live') drawNodes(ck, canvas, step.nodes, options);
      else {
        // An effect may reach further than the layers of its group.
        const { width, height } = this.document;
        const inside = () => this.paintSteps(canvas, step.steps, zoom, drawSlot);
        drawGroup(ck, canvas, step.node, options, inside, { x: 0, y: 0, width, height });
      }
  }

  private paintSheet(canvas: any, { image, frame }: Sheet, zoom: number): void {
    const { ck } = this;
    const { FilterMode, MipmapMode } = ck;
    // Enlarged pixels stay square, so that one can see where a layer ends.
    const isEnlarged = zoom * frame.width >= image.width();
    canvas.drawImageRectOptions(
      image,
      ck.XYWHRect(0, 0, image.width(), image.height()),
      ck.XYWHRect(frame.x, frame.y, frame.width, frame.height),
      isEnlarged ? FilterMode.Nearest : FilterMode.Linear,
      isEnlarged ? MipmapMode.None : MipmapMode.Linear,
      null,
    );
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
    this.forgetSteps();
    this.sheet?.delete();
    this.sheet = undefined;
  }

  private forgetSteps(): void {
    const forget = (steps: readonly ReadyStep[] = []) => {
      for (const step of steps)
        if (step.kind === 'sheet') step.image.delete();
        else if (step.kind === 'group') forget(step.steps);
    };
    forget(this.steps);
    this.steps = undefined;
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
