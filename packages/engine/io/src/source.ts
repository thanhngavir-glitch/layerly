import type { PathData, Rect } from '@design-studio/geometry';
import type { GlyphRun, RenderNode, RenderScope, TextBlock } from '@design-studio/renderer-api';

/** Layers to write into a file, back to front and in world coordinates. */
export type ExportSource = {
  nodes: readonly RenderNode[];
  area: Rect;
  name: string;
};
/** An upright PNG or JPEG. */
export type ExportPicture = {
  bytes: Uint8Array;
  type: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
};
export type ExportAssets = {
  /** The stored pictures that the layers use. One that could not be read is missing. */
  pictures: ReadonlyMap<string, ExportPicture>;
  glyphs(block: TextBlock): GlyphRun[];
  /** The file of a font, or nothing for a font with coloured signs, which are drawn as pictures. */
  font(family: string, weight: number): Uint8Array | undefined;
  /** A single coloured sign. `box` is measured from where the sign is placed. */
  glyphPicture(run: GlyphRun, id: number): (Omit<ExportPicture, 'type'> & { box: Rect }) | undefined;
};
/** What a file cannot contain the way it is on the canvas. */
export type ExportWarning = 'emoji' | 'missing-picture';

export const picturesOf = (nodes: readonly RenderNode[]): Set<string> =>
  new Set(
    nodes.flatMap(({ fills = [], stroke }) =>
      [...fills, ...(stroke?.paints ?? [])].flatMap(({ image }) => (image ? [image.hash] : [])),
    ),
  );

/** Goes through the layers and tells when a clip or a group with an opacity starts and ends. */
export function walk(
  nodes: readonly RenderNode[],
  { enter, leave, draw }: {
    enter(scope: RenderScope): void;
    leave(scope: RenderScope): void;
    draw(node: RenderNode): void;
  },
): void {
  let open: readonly RenderScope[] = [];
  const change = (next: readonly RenderScope[]) => {
    let shared = 0;
    while (shared < open.length && open[shared] === next[shared]) shared += 1;
    for (let index = open.length - 1; index >= shared; index -= 1) leave(open[index]!);
    for (const scope of next.slice(shared)) enter(scope);
    open = next;
  };
  for (const node of nodes) {
    change(node.scopes);
    draw(node);
  }
  change([]);
}

/** The outline of a layer, made larger or smaller for the stroke of a plain rectangle. */
export function outlineOf(node: RenderNode, inset = 0): PathData | undefined {
  const { shape, path } = node;
  if (shape?.kind !== 'RECT') return path;
  const [right, bottom] = [shape.width - inset, shape.height - inset];
  return {
    windingRule: 'NONZERO',
    commands: [
      { command: 'M', values: [inset, inset] },
      { command: 'L', values: [right, inset] },
      { command: 'L', values: [right, bottom] },
      { command: 'L', values: [inset, bottom] },
      { command: 'Z', values: [] },
    ],
  };
}

/**
 * How to draw a stroke that lies inside or outside of its outline: a plain rectangle is moved,
 * anything else is drawn twice as wide and clipped.
 */
export function strokePlan(
  node: RenderNode,
  { width, align }: NonNullable<RenderNode['stroke']>,
): {
  path?: PathData;
  width: number;
  clip?: 'INSIDE' | 'OUTSIDE';
} {
  if (align === 'CENTER') return { path: node.strokePath ?? outlineOf(node), width };
  if (node.shape?.kind === 'RECT')
    return { path: outlineOf(node, align === 'INSIDE' ? width / 2 : -width / 2), width };
  return { path: node.strokePath ?? node.path, width: width * 2, clip: align };
}

/** Both formats need an even number of lengths, and one that is not zero. */
export function dashOf(lengths: readonly number[]): number[] {
  if (!lengths.some((length) => length > 0)) return [];
  return lengths.length % 2 ? [...lengths, ...lengths] : [...lengths];
}
