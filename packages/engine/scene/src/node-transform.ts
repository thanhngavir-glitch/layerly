import type { DocumentStore, NodeProperties } from '@design-studio/document';
import {
  applyMatrix,
  DEGREES,
  multiplyMatrix,
  rotateMatrix,
  translateMatrix,
  type Matrix,
} from '@design-studio/geometry';

export type Placement = Pick<NodeProperties, 'bounds' | 'transform'>;

/**
 * A node sits at `bounds`, is mirrored by the linear part of `transform.matrix`, then turned by
 * `transform.rotation` degrees. Both happen about the centre of `bounds`.
 */
export function localTransform({ bounds, transform }: Placement): Matrix {
  const [a, b, c, d] = transform.matrix;
  if (!transform.rotation && a === 1 && d === 1 && !b && !c)
    return translateMatrix(bounds.x, bounds.y);
  const center = { x: bounds.width / 2, y: bounds.height / 2 };
  return multiplyMatrix(
    multiplyMatrix(
      translateMatrix(bounds.x + center.x, bounds.y + center.y),
      rotateMatrix(transform.rotation * DEGREES),
    ),
    multiplyMatrix([a, b, c, d, 0, 0], translateMatrix(-center.x, -center.y)),
  );
}

/** The placement that gives a box of the same size the wanted transform inside its parent. */
export function placementFor(local: Matrix, current: Placement): Placement {
  const { width, height } = current.bounds;
  const [a, b, c, d] = local;
  const mirrored = a * d - b * c < 0;
  const [fa, , , fd] = current.transform.matrix;
  // Keep the axis the node was already mirrored on, so its data does not change needlessly.
  const flip: Matrix = !mirrored
    ? fa < 0 && fd < 0
      ? [-1, 0, 0, -1, 0, 0]
      : [1, 0, 0, 1, 0, 0]
    : fd < 0
      ? [1, 0, 0, -1, 0, 0]
      : [-1, 0, 0, 1, 0, 0];
  const rotation = Math.atan2(b * flip[0], a * flip[0]) / DEGREES;
  const center = applyMatrix(local, { x: width / 2, y: height / 2 });
  return {
    bounds: { width, height, x: tidy(center.x - width / 2), y: tidy(center.y - height / 2) },
    transform: { ...current.transform, matrix: flip, rotation: normalizeDegrees(rotation) },
  };
}

/** Removes the noise that floating point arithmetic leaves behind. */
export function tidy(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Into the range above -180 up to 180. */
export function normalizeDegrees(value: number): number {
  const turned = ((((value + 180) % 360) + 360) % 360) - 180;
  return tidy(turned === -180 ? 180 : turned);
}

export function absoluteTransform(store: DocumentStore, id: string | null): Matrix {
  let result: Matrix = [1, 0, 0, 1, 0, 0];
  for (let current = id; current; current = store.parentOf(current)) {
    const node = store.getNode(current, false);
    if (!node || node.type === 'PAGE') break;
    result = multiplyMatrix(localTransform(node.properties), result);
  }
  return result;
}
