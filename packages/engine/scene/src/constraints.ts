import type { NodeProperties } from '@design-studio/document';
import { mapNetwork, type Rect } from '@design-studio/geometry';

/** The box around some layers before and after it got another size. */
export type Fit = {
  from: Rect;
  to: Rect;
  /** True inside of a group, whose layers grow with it whatever their own constraints are. */
  scales?: boolean;
};
type Constraint = NodeProperties['constraints']['horizontal'];

/** Where a stretch of the box ends up, as its start and its length. */
function along(
  constraint: Constraint,
  start: number,
  length: number,
  from: [start: number, length: number],
  to: [start: number, length: number],
): [number, number] {
  const near = start - from[0] + to[0];
  const grown = to[1] - from[1];
  switch (constraint) {
    case 'MAX':
      return [near + grown, length];
    case 'CENTER':
      return [near + grown / 2, length];
    case 'STRETCH':
      return [near, Math.max(0, length + grown)];
    case 'SCALE': {
      const factor = from[1] > 0 ? to[1] / from[1] : 1;
      return [to[0] + (start - from[0]) * factor, length * factor];
    }
    default:
      return [near, length];
  }
}

/** Follows the constraints for a box whose sides are parallel to those of the box around it. */
export function fitBox(box: Rect, constraints: NodeProperties['constraints'], fit: Fit): Rect {
  const { from, to } = fit;
  const { horizontal, vertical } = fit.scales
    ? { horizontal: 'SCALE' as const, vertical: 'SCALE' as const }
    : constraints;
  const [x, width] = along(horizontal, box.x, box.width, [from.x, from.width], [to.x, to.width]);
  const [y, height] = along(vertical, box.y, box.height, [from.y, from.height], [to.y, to.height]);
  return { x, y, width, height };
}

/**
 * The layer after the box around it got another size. A turned layer keeps its own size, because
 * its sides do not run along those of the box; only its centre moves.
 */
export function constrained(properties: NodeProperties, fit: Fit): NodeProperties {
  const { bounds, transform, constraints, points, vectorNetwork, path } = properties;
  const next = fitBox(bounds, constraints, fit);
  if (transform.rotation % 180 !== 0) {
    next.x += (next.width - bounds.width) / 2;
    next.y += (next.height - bounds.height) / 2;
    next.width = bounds.width;
    next.height = bounds.height;
  }
  if (
    next.x === bounds.x &&
    next.y === bounds.y &&
    next.width === bounds.width &&
    next.height === bounds.height
  )
    return properties;
  const [sx, sy] = [ratio(next.width, bounds.width), ratio(next.height, bounds.height)];
  const result = { ...properties, bounds: next };
  if (sx === 1 && sy === 1) return result;
  const scale = ({ x, y }: { x: number; y: number }) => ({ x: x * sx, y: y * sy });
  if (points.length > 0) result.points = points.map(scale);
  if (vectorNetwork)
    result.vectorNetwork = mapNetwork(vectorNetwork, scale) as typeof vectorNetwork;
  if (path)
    result.path = {
      ...path,
      commands: path.commands.map((command) => ({
        ...command,
        values: command.values.map((value, index) => value * (index % 2 === 0 ? sx : sy)),
      })),
    };
  return result;
}

const ratio = (after: number, before: number) => (before > 0 ? after / before : 1);
