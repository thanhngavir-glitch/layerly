import {
  multiplyMatrix,
  transformRect,
  type ImageFit,
  type Matrix,
  type PathData,
  type Point,
  type Rect,
  type Size,
} from '@design-studio/geometry';

export type ColorSpace = 'srgb' | 'display-p3';
/** Red, green, blue and alpha, each from 0 to 1. */
export type Rgba = [number, number, number, number];
/** `x` and `y` are the world position of the top left corner; sizes are in CSS pixels. */
export type Viewport = {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
  pixelRatio?: number;
};
/** A stored picture. `box` is the size of the layer it is placed in. */
export type ImageFill = ImageFit & { hash: string; box: Size };
/** Where a picture can be seen. The size is that of the stored picture. */
export type PictureAlpha = Size & {
  /** From 0 to 1, at a pixel of the stored picture. */
  at(x: number, y: number): number;
};
/** With an image, `color` only stands in for it where the picture is too small to see. */
export type Paint = { color: Rgba; opacity?: number; blendMode?: string; image?: ImageFill };
export type StrokeAlign = 'INSIDE' | 'CENTER' | 'OUTSIDE';
export type RenderStroke = {
  paints: Paint[];
  width: number;
  align: StrokeAlign;
  cap: 'BUTT' | 'ROUND' | 'SQUARE';
  join: 'MITER' | 'BEVEL' | 'ROUND';
  dash: number[];
  /** A filled arrow head, painted with the stroke colour. */
  head?: PathData;
};
/** Something inherited from the ancestors that affects how a node is painted. */
export type RenderScope =
  | { kind: 'clip'; path: PathData; transform: Matrix }
  | { kind: 'opacity'; opacity: number };
export type RenderNode = {
  id: string;
  /** A hint for faster drawing. `path` always describes the same outline. */
  shape?: { kind: 'RECT' | 'OVAL'; width: number; height: number };
  path?: PathData;
  /** The lines to stroke when they are not simply the edge of `path`. */
  strokePath?: PathData;
  fills?: Paint[];
  stroke?: RenderStroke;
  transform: Matrix;
  /** The world box around the geometry. */
  bounds: Rect;
  /** The world box around everything painted, strokes included. */
  paintBounds: Rect;
  /** Outermost first. Siblings share the same objects, so they can be compared by identity. */
  scopes: readonly RenderScope[];
  /** Drawn instead of `fills`, which only tell whether the layer has any. */
  text?: TextBlock;
  /**
   * An instance is painted as these, back to front and nothing else. They are in the coordinates
   * of the node, and instances that look the same share them.
   */
  content?: readonly RenderNode[];
};

/** Puts what an instance is painted as in its place in the world. Other nodes stay as they are. */
export function expandNode(node: RenderNode): readonly RenderNode[] {
  const { id, transform, scopes, content } = node;
  if (!content) return [node];
  const placedScopes = new Map<RenderScope, RenderScope>();
  const placedLists = new Map<readonly RenderScope[], readonly RenderScope[]>();
  // Nodes that share their scopes go on sharing them, so they can still be told apart.
  const place = (scope: RenderScope): RenderScope => {
    if (scope.kind === 'opacity') return scope;
    let placed = placedScopes.get(scope);
    if (!placed) {
      placed = { ...scope, transform: multiplyMatrix(transform, scope.transform) };
      placedScopes.set(scope, placed);
    }
    return placed;
  };
  return content.map((inside) => {
    let list = placedLists.get(inside.scopes);
    if (!list) {
      list = inside.scopes.length > 0 ? [...scopes, ...inside.scopes.map(place)] : scopes;
      placedLists.set(inside.scopes, list);
    }
    return {
      ...inside,
      id: inside.id ? `${id}/${inside.id}` : id,
      transform: multiplyMatrix(transform, inside.transform),
      bounds: transformRect(transform, inside.bounds),
      paintBounds: transformRect(transform, inside.paintBounds),
      scopes: list,
    };
  });
}
export type SceneDiff = {
  upsert: RenderNode[];
  remove: string[];
  /** The complete paint order, back to front. Present only when it changed. */
  order?: string[];
};

/** Overlay geometry is in CSS pixels relative to the canvas and is drawn above the document. */
export type OverlayItem =
  | {
      kind: 'outline';
      points: Point[];
      closed?: boolean;
      color: Rgba;
      width?: number;
      fill?: Rgba;
    }
  | {
      kind: 'path';
      path: PathData;
      transform: Matrix;
      color: Rgba;
      width?: number;
      fill?: Rgba;
    }
  | { kind: 'handle'; center: Point; size: number; angle?: number; round?: boolean; color: Rgba; fill?: Rgba }
  | {
      kind: 'label';
      text: string;
      /** The left edge, or the centre when `align` says so, and the top of the text box. */
      position: Point;
      color: Rgba;
      background?: Rgba;
      align?: 'left' | 'center';
      maxWidth?: number;
      angle?: number;
      bold?: boolean;
      padding?: number;
      radius?: number;
    }
  | { kind: 'cursor'; position: Point; color: Rgba; textColor: Rgba; label: string };

export type SnapshotRequest = {
  width: number;
  height: number;
  format?: 'png' | 'jpeg';
  scale?: number;
};
/** Layers on their own, for a file. Everything is in world coordinates. */
export type ImageRequest = {
  nodes: RenderNode[];
  area: Rect;
  scale: number;
  /** Puts white behind the layers, for files that cannot be see-through. */
  opaque?: boolean;
};
export type FrameStats = { frameMs: number; visibleNodes: number; culledNodes: number };
export interface Renderer {
  init(
    target: HTMLCanvasElement | OffscreenCanvas,
    opts: { colorSpace: ColorSpace },
  ): Promise<void>;
  applySceneDiff(diff: SceneDiff): void;
  setViewport(v: Viewport): void;
  setOverlay(items: OverlayItem[]): void;
  /** The width of a label in CSS pixels, without padding. */
  measureLabel(text: string): number;
  render(): FrameStats;
  snapshot(req: SnapshotRequest): Promise<Uint8Array>;
  dispose(): void;
}
export interface GeometryKernel {
  boolean(paths: PathData[], op: 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE'): PathData;
  strokeToPath(path: PathData, stroke: { width: number }): PathData;
  simplify(path: PathData): PathData;
}
/** How a stretch of text looks. */
export type TextLook = {
  fontFamily: string;
  fontWeight: number;
  fontSize: number;
  /** The height of a line as a multiple of the font size. */
  lineHeight: number;
  /** Extra space after each character, in the units of the layer. */
  letterSpacing: number;
  color: Rgba;
};
export type TextBlock = {
  text: string;
  /** Together they cover the whole text. An empty text has one of length 0. */
  runs: { length: number; look: TextLook }[];
  align: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED';
  verticalAlign: 'TOP' | 'CENTER' | 'BOTTOM';
  box: Size;
  /** False for a text that grows sideways instead of starting new lines. */
  wraps: boolean;
};
export type TextLine = { start: number; end: number; top: number; bottom: number };
/** Glyphs that share a font, positioned in the coordinates of the layer. */
export type GlyphRun = {
  fontFamily: string;
  fontWeight: number;
  fontSize: number;
  color: Rgba;
  /** `text` is what a reader sees in this place, empty where several glyphs make up one sign. */
  glyphs: { id: number; x: number; y: number; text: string }[];
};
/**
 * Breaks text into lines and finds places in it. Positions in the text count UTF-16 units, and
 * coordinates start at the top left corner of the layer.
 */
export interface TextShaper {
  /** The space that the text takes up, whatever the size of its box. */
  measure(block: TextBlock): Size;
  /** The box around the letters themselves in whole units, or nothing when there are none. */
  ink(block: TextBlock): Rect | undefined;
  lines(block: TextBlock): TextLine[];
  /** Where the caret stands in front of a character. */
  caret(block: TextBlock, index: number): { x: number; top: number; bottom: number };
  selection(block: TextBlock, start: number, end: number): Rect[];
  indexAt(block: TextBlock, point: Point): number;
  glyphs(block: TextBlock): GlyphRun[];
  /** Whether every font for the text is here, so that measuring it gives the final result. */
  isReady(block: TextBlock): boolean;
  /** Loads the fonts of the text. Resolves even when one cannot be loaded. */
  prepare(block: TextBlock): Promise<void>;
  /** Families that do not exist and are replaced by another font. */
  missingFonts(block: TextBlock): string[];
}
