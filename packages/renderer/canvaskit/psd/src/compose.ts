import {
  crop,
  unionRect,
  visibleBounds,
  type Pixels,
  type PsdNode,
  type PsdPicture,
  type Rect,
} from '@design-studio/psd-io';
import { blendMode, drawPixels, isolated, withPaint } from './canvaskit.js';

export type ComposeOptions = {
  /** Returns nothing for a picture that is not loaded yet. It stays owned by the caller. */
  image: (picture: PsdPicture) => any | undefined;
  isVisible: (node: PsdNode) => boolean;
  /** For canvases that are not at the size of the document. */
  isSmooth?: boolean;
};

/**
 * Puts the pictures of layers together the way Photoshop stacks them. The canvas has the
 * coordinates of the document. Used by the server and by the viewer, so both give the same.
 */
export function drawNodes(
  ck: any,
  canvas: any,
  nodes: readonly PsdNode[],
  options: ComposeOptions,
): void {
  const { isVisible } = options;
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    const clipped: PsdNode[] = [];
    while (nodes[index + 1]?.clipped) clipped.push(nodes[(index += 1)]!);
    // Layers clipped to a hidden one are hidden with it.
    if (!isVisible(node)) continue;
    const shown = clipped.filter(isVisible);
    if (shown.length > 0) drawClipped(ck, canvas, node, shown, options);
    else drawNode(ck, canvas, node, options);
  }
}

type Look = { blend?: string; opacity?: number };

function drawNode(
  ck: any,
  canvas: any,
  node: PsdNode,
  options: ComposeOptions,
  look: Look = {},
): void {
  const { blend = node.blend, opacity = node.opacity } = look;
  if (!node.children) {
    const isText = node.blendsAsText && blend === 'normal';
    if (node.picture)
      drawPicture(ck, canvas, node.picture, options, isText ? 'text' : blendMode(ck, blend));
    return;
  }
  const children = node.children;
  drawGroup(ck, canvas, { ...node, blend, opacity }, options, () =>
    drawNodes(ck, canvas, children, options),
  );
}

/** Whether a group only keeps layers together, and changes nothing about how they look. */
export const isTransparentGroup = ({ blend, opacity, mask }: PsdNode): boolean =>
  blend === 'pass through' && opacity >= 1 && !mask;

/** Puts whatever `drawInside` draws on the canvas in the way the group is drawn. */
export function drawGroup(
  ck: any,
  canvas: any,
  group: PsdNode,
  options: ComposeOptions,
  drawInside: () => void,
  bounds = group.frame,
): void {
  if (isTransparentGroup(group)) return drawInside();
  isolated(
    ck,
    canvas,
    { blend: blendMode(ck, group.blend), alpha: group.opacity },
    () => {
      drawInside();
      if (group.mask) applyMask(ck, canvas, { ...group, frame: bounds }, options);
    },
    bounds,
  );
}

function drawPicture(
  ck: any,
  canvas: any,
  picture: PsdPicture,
  { image, isSmooth }: ComposeOptions,
  blend?: any,
): void {
  const pixels = image(picture);
  if (!pixels) return;
  withPaint(ck, { blend }, (paint) =>
    canvas.drawImageOptions(
      pixels,
      picture.x,
      picture.y,
      isSmooth ? ck.FilterMode.Linear : ck.FilterMode.Nearest,
      ck.MipmapMode.None,
      paint,
    ),
  );
}

function applyMask(ck: any, canvas: any, { mask, frame }: PsdNode, options: ComposeOptions): void {
  isolated(
    ck,
    canvas,
    { blend: ck.BlendMode.DstIn },
    () => {
      canvas.clear(ck.Color4f(0, 0, 0, mask!.outside));
      if (mask!.picture) drawPicture(ck, canvas, mask!.picture, options, ck.BlendMode.Src);
    },
    frame,
  );
}

/**
 * The colors of the clipped layers are worked out on a solid copy of the base, which is then cut
 * to its outline. Blending on the soft edges directly would let them spill over it.
 */
function drawClipped(
  ck: any,
  canvas: any,
  base: PsdNode,
  clipped: readonly PsdNode[],
  options: ComposeOptions,
): void {
  const { BlendMode } = ck;
  const drawBase = () => drawNode(ck, canvas, base, options, { blend: 'normal' });
  const { shape } = base;
  isolated(
    ck,
    canvas,
    { blend: blendMode(ck, base.blend) },
    () => {
      if (shape) {
        drawBase();
        drawPicture(ck, canvas, shape, options, BlendMode.DstOut);
      }
      isolated(
        ck,
        canvas,
        { blend: shape ? BlendMode.Plus : BlendMode.SrcOver },
        () => {
          drawSolid(ck, canvas, drawBase, base.frame);
          drawNodes(
            ck,
            canvas,
            clipped.map((node) => ({ ...node, clipped: false })),
            options,
          );
          const cut = { blend: BlendMode.DstIn, alpha: shape ? base.opacity : 1 };
          const drawOutline = () => (shape ? drawPicture(ck, canvas, shape, options) : drawBase());
          isolated(ck, canvas, cut, drawOutline, base.frame);
        },
        base.frame,
      );
    },
    base.frame,
  );
}

function drawSolid(ck: any, canvas: any, draw: () => void, bounds: Rect): void {
  const filter = ck.ColorFilter.MakeMatrix([
    ...[1, 0, 0, 0, 0],
    ...[0, 1, 0, 0, 0],
    ...[0, 0, 1, 0, 0],
    ...[0, 0, 0, 0, 1],
  ]);
  withPaint(ck, {}, (paint) => {
    paint.setColorFilter(filter);
    canvas.saveLayer(paint, ck.XYWHRect(bounds.x, bounds.y, bounds.width, bounds.height));
  });
  draw();
  canvas.restore();
  filter.delete();
}

/** The box of everything a node shows now. */
export function shownFrame(
  node: PsdNode,
  isVisible: ComposeOptions['isVisible'],
): Rect | undefined {
  if (!node.children) return node.frame.width > 0 && node.frame.height > 0 ? node.frame : undefined;
  return node.children
    .filter(isVisible)
    .reduce<
      Rect | undefined
    >((all, child) => unionRect(all, shownFrame(child, isVisible)), undefined);
}

export type Composed = Pixels & { x: number; y: number };

/**
 * One layer or group on its own, on nothing. It is drawn as Normal, because there is nothing
 * below to blend with, and even when it is hidden. Layers hidden inside a group stay hidden.
 */
export function composeNode(
  ck: any,
  node: PsdNode,
  options: ComposeOptions,
  { trim = true } = {},
): Composed | undefined {
  const frame = shownFrame(node, options.isVisible);
  if (!frame) return undefined;
  return finish(
    drawPixels(ck, frame, (canvas) => drawNode(ck, canvas, node, options, { blend: 'normal' })),
    frame,
    trim,
  );
}

/** Everything that is visible within an area of the document. */
export function composeArea(
  ck: any,
  nodes: readonly PsdNode[],
  area: Rect,
  options: ComposeOptions,
  { trim = false } = {},
): Composed | undefined {
  return finish(
    drawPixels(ck, area, (canvas) => drawNodes(ck, canvas, nodes, options)),
    area,
    trim,
  );
}

function finish(pixels: Pixels, frame: Rect, trim: boolean): Composed | undefined {
  const seen = visibleBounds(pixels);
  if (!seen) return undefined;
  if (!trim) return { ...pixels, x: frame.x, y: frame.y };
  return { ...crop(pixels, seen), x: frame.x + seen.x, y: frame.y + seen.y };
}
