import type { NodeProperties } from '@design-studio/document';
import {
  applyMatrix,
  identityMatrix,
  invertMatrix,
  multiplyMatrix,
  rectCorners,
  scaleMatrix,
  translateMatrix,
  type Matrix,
  type Rect,
} from '@design-studio/geometry';
import { localTransform } from '@design-studio/scene';
import type { DesignReader } from './node-memory.js';

/** Less than anybody can see, and more than what calculating leaves behind. */
const NOTICEABLE = 0.02;

/** Leads from a layer to the frame that stands for the document. */
export function matrixIn(store: DesignReader, frame: string, id: string): Matrix {
  let matrix = identityMatrix();
  for (let current: string | null = id; current && current !== frame; ) {
    const node = store.getNode(current, false);
    if (!node) break;
    matrix = multiplyMatrix(localTransform(node.properties), matrix);
    current = node.parentId;
  }
  return matrix;
}

/** What was done to a picture since its pixels were at `box` in the document. */
export function pictureMatrix(
  matrix: Matrix,
  { width, height }: NodeProperties['bounds'],
  box: Rect,
): Matrix {
  const grown = scaleMatrix(width / (box.width || 1), height / (box.height || 1));
  return multiplyMatrix(multiplyMatrix(matrix, grown), translateMatrix(-box.x, -box.y));
}

/** What still has to happen after `before` to get to `after`. */
export const changeFrom = (before: Matrix, after: Matrix): Matrix =>
  multiplyMatrix(after, invertMatrix(before));

export type Change =
  | { type: 'none' }
  | { type: 'move'; dx: number; dy: number; isExact: boolean }
  | { type: 'transform'; matrix: Matrix };

/** What a matrix does to a box, without the tiny errors of calculating with it. */
export function describeChange(matrix: Matrix, box: Rect): Change {
  const moves = rectCorners(box).map((corner) => {
    const { x, y } = applyMatrix(matrix, corner);
    return { x: x - corner.x, y: y - corner.y };
  });
  const [{ x, y }] = moves as [{ x: number; y: number }];
  if (moves.some((each) => Math.abs(each.x - x) > NOTICEABLE || Math.abs(each.y - y) > NOTICEABLE))
    return { type: 'transform', matrix };
  const [dx, dy] = [Math.round(x) || 0, Math.round(y) || 0];
  const isExact = Math.abs(x - dx) <= NOTICEABLE && Math.abs(y - dy) <= NOTICEABLE;
  if (dx === 0 && dy === 0 && isExact) return { type: 'none' };
  return { type: 'move', dx, dy, isExact };
}
