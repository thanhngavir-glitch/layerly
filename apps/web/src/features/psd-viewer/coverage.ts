import {
  intersectRect,
  unionRect,
  type PsdNode,
  type PsdPicture,
  type Rect,
} from '@design-studio/psd-io';
import type { Point } from './hit-test.js';

/** Looking at fewer pixels than there are is enough to see whether there is anything. */
const SIDE = 96;
/** Fainter pixels cannot be seen. */
const LEAST_ALPHA = 8;

function boxAround(corners: readonly Point[]): Rect {
  return corners.reduce<Rect | undefined>(
    (all, { x, y }) => unionRect(all, { x, y, width: 1e-6, height: 1e-6 }),
    undefined,
  )!;
}

const leavesOf = (node: PsdNode, isVisible: (node: PsdNode) => boolean): PsdNode[] =>
  node.children
    ? node.children.filter(isVisible).flatMap((child) => leavesOf(child, isVisible))
    : [node];

/** A layer, or one with others clipped to it, and the groups around it. */
export type Covering = { base: PsdNode; parents: readonly PsdNode[] };

/** The pictures of a layer that reach into an area with these corners. */
export function picturesWithin(
  { base }: Covering,
  corners: readonly Point[],
  isVisible: (node: PsdNode) => boolean,
): PsdPicture[] {
  const box = boxAround(corners);
  return leavesOf(base, isVisible).flatMap(({ picture }) =>
    picture && intersectRect(picture, box) ? [picture] : [],
  );
}
/** What has to be loaded before `hasPixels` can tell. */
export const masksOf = ({ parents }: Covering): PsdPicture[] =>
  parents.flatMap(({ mask }) => mask?.picture ?? []);

let context: OffscreenCanvasRenderingContext2D | undefined;

/**
 * Whether these pictures have something to see within the area. What the masks of the groups
 * around them hide does not count.
 */
export function hasPixels(
  pictures: readonly PsdPicture[],
  { parents }: Covering,
  corners: readonly Point[],
  bitmapOf: (hash: string) => ImageBitmap | undefined,
): boolean {
  if (pictures.length === 0) return false;
  const box = boxAround(corners);
  context ??= new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true })!;
  // This also forgets the area of the time before.
  context.canvas.width = SIDE;
  context.imageSmoothingQuality = 'medium';
  const [across, down] = [SIDE / box.width, SIDE / box.height];
  context.setTransform(across, 0, 0, down, -box.x * across, -box.y * down);
  context.beginPath();
  for (const { x, y } of corners) context.lineTo(x, y);
  context.clip();
  const draw = (picture: PsdPicture) => {
    const bitmap = bitmapOf(picture.hash);
    if (bitmap) context!.drawImage(bitmap, picture.x, picture.y, picture.width, picture.height);
  };
  pictures.forEach(draw);
  for (const { mask } of parents) {
    // A mask that shows everything around its picture hides too little to look at.
    if (!mask || mask.outside > 0) continue;
    context.globalCompositeOperation = 'destination-in';
    if (mask.picture) draw(mask.picture);
    else context.clearRect(box.x, box.y, box.width, box.height);
  }
  const { data } = context.getImageData(0, 0, SIDE, SIDE);
  for (let at = 3; at < data.length; at += 4) if (data[at]! >= LEAST_ALPHA) return true;
  return false;
}
