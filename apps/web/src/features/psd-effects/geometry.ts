import type { EffectLook } from '@design-studio/effects';
import type { Rect } from '@design-studio/psd-io';

export type Point = { x: number; y: number };
type Placed = Pick<EffectLook, 'x' | 'y' | 'scale' | 'rotation'>;

const turned = ({ x, y }: Point, degrees: number): Point => {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};

/** From the measures of an effect, counted from its pivot, to those of the document. */
export function toDocument({ x, y, scale, rotation }: Placed, point: Point): Point {
  const to = turned({ x: point.x * scale, y: point.y * scale }, rotation);
  return { x: to.x + x, y: to.y + y };
}

export function toEffect({ x, y, scale, rotation }: Placed, point: Point): Point {
  const to = turned({ x: point.x - x, y: point.y - y }, -rotation);
  return { x: to.x / scale, y: to.y / scale };
}

/** The corners of an effect in the document, clockwise from the top left one. */
export function cornersOf(look: Placed, { x, y, width, height }: Rect): Point[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ].map((corner) => toDocument(look, corner));
}

/** The upright box around an effect in the document. */
export function boundsOf(look: Placed, box: Rect): Rect {
  const corners = cornersOf(look, box);
  const [left, top] = [
    Math.min(...corners.map(({ x }) => x)),
    Math.min(...corners.map(({ y }) => y)),
  ];
  return {
    ...{ x: left, y: top },
    width: Math.max(...corners.map(({ x }) => x)) - left,
    height: Math.max(...corners.map(({ y }) => y)) - top,
  };
}

/** Into the range above -180 up to 180, without the noise of calculating with fractions. */
export function tidyDegrees(value: number): number {
  const turnedBack = ((((value + 180) % 360) + 360) % 360) - 180;
  return Math.round((turnedBack === -180 ? 180 : turnedBack) * 100) / 100 || 0;
}
