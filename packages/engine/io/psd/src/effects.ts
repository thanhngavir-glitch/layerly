/** Red, green and blue from 0 to 1. */
export type Rgb = [number, number, number];
export type GradientStop = { at: number; color: Rgb; alpha: number };

/** The layer effects this app can draw, in pixels of the document. */
export type LayerEffects = {
  /** The mask hides the effects too, instead of giving them their shape. */
  isMaskedAfterwards: boolean;
  shadows: {
    dx: number;
    dy: number;
    size: number;
    /** How much of the size is solid, from 0 to 1. */
    spread: number;
    color: Rgb;
    opacity: number;
    /** The layer cuts the shadow out, which only shows when its fill is transparent. */
    isHiddenByLayer: boolean;
  }[];
  glow?: { size: number; spread: number; range: number; color: Rgb; opacity: number };
  strokes: {
    size: number;
    position: 'inside' | 'center' | 'outside';
    color: Rgb;
    opacity: number;
    blend: string;
  }[];
  colors: { color: Rgb; opacity: number; blend: string }[];
  gradients: {
    stops: GradientStop[];
    /** Degrees, counterclockwise from pointing right. */
    angle: number;
    scale: number;
    /** Parts of the width and height of the layer. */
    offset: { x: number; y: number };
    opacity: number;
    blend: string;
  }[];
};

type Stop<T> = { location: number; midpoint: number } & T;

/** The value between two stops. The midpoint is where both count the same. */
function valueAt<T>(
  stops: readonly Stop<T>[],
  at: number,
  mix: (from: Stop<T>, to: Stop<T>, part: number) => number[],
): number[] {
  const first = stops[0]!;
  const last = stops.at(-1)!;
  if (at <= first.location) return mix(first, first, 0);
  if (at >= last.location) return mix(last, last, 0);
  const index = stops.findIndex((stop) => stop.location >= at);
  const from = stops[index - 1]!;
  const to = stops[index]!;
  const part = (at - from.location) / (to.location - from.location || 1);
  const middle = Math.min(0.99, Math.max(0.01, to.midpoint));
  return mix(
    from,
    to,
    part <= middle ? (0.5 * part) / middle : 0.5 + (0.5 * (part - middle)) / (1 - middle),
  );
}

const STEPS_BETWEEN_STOPS = 12;

/** A curve through all stops instead of straight lines, which is Photoshop's smoothness. */
function smoothen(stops: readonly GradientStop[], amount: number): GradientStop[] {
  const values = ({ color, alpha }: GradientStop) => [...color, alpha];
  const smooth: GradientStop[] = [];
  for (let index = 0; index + 1 < stops.length; index += 1) {
    const from = stops[index]!;
    const to = stops[index + 1]!;
    const before = values(stops[index - 1] ?? from);
    const after = values(stops[index + 2] ?? to);
    const [start, end] = [values(from), values(to)];
    smooth.push(from);
    if (start.every((value, channel) => value === end[channel])) continue;
    for (let step = 1; step < STEPS_BETWEEN_STOPS; step += 1) {
      const t = step / STEPS_BETWEEN_STOPS;
      const [r, g, b, alpha] = start.map((value, channel) => {
        const last = end[channel]!;
        const leave = (last - before[channel]!) / 2;
        const arrive = (after[channel]! - value) / 2;
        const curve =
          value * (2 * t ** 3 - 3 * t ** 2 + 1) +
          leave * (t ** 3 - 2 * t ** 2 + t) +
          last * (3 * t ** 2 - 2 * t ** 3) +
          arrive * (t ** 3 - t ** 2);
        const line = value + (last - value) * t;
        return Math.min(1, Math.max(0, line + (curve - line) * amount));
      }) as [number, number, number, number];
      smooth.push({ at: from.at + (to.at - from.at) * t, color: [r, g, b], alpha });
    }
  }
  smooth.push(stops.at(-1)!);
  return smooth;
}

/** Joins the separate color and opacity stops of a gradient into one list. */
export function mergeStops(
  colors: readonly Stop<{ color: Rgb }>[],
  opacities: readonly Stop<{ opacity: number }>[],
  isReversed: boolean,
  smoothness = 0,
): GradientStop[] {
  if (colors.length === 0) return [];
  const byLocation = (a: { location: number }, b: { location: number }) => a.location - b.location;
  const tints = [...colors].sort(byLocation);
  const alphas = opacities.length
    ? [...opacities].sort(byLocation)
    : [{ location: 0, midpoint: 0.5, opacity: 1 }];
  const places = new Set<number>([0, 1]);
  for (const list of [tints, alphas])
    list.forEach(({ location, midpoint }, index) => {
      places.add(location);
      const before = list[index - 1];
      if (before && midpoint !== 0.5)
        places.add(before.location + (location - before.location) * midpoint);
    });
  const corners = [...places]
    .sort((a, b) => a - b)
    .map((at) => ({
      at,
      color: valueAt(tints, at, (from, to, part) =>
        from.color.map((value, channel) => value + (to.color[channel]! - value) * part),
      ) as Rgb,
      alpha: valueAt(alphas, at, (from, to, part) => [
        from.opacity + (to.opacity - from.opacity) * part,
      ])[0]!,
    }));
  const stops = smoothness > 0 ? smoothen(corners, smoothness) : corners;
  if (!isReversed) return stops;
  return stops.reverse().map((stop) => ({ ...stop, at: 1 - stop.at }));
}
