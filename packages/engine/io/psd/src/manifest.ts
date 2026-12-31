/** Pixels of the document. The origin is the top left corner of the canvas. */
export type Rect = { x: number; y: number; width: number; height: number };

export type PsdNodeKind = 'group' | 'pixel' | 'text' | 'shape' | 'smart' | 'fill' | 'adjustment';

/** A PNG in the store of derived pictures, and where its pixels belong. */
export type PsdPicture = Rect & { hash: string; bytes: number };

/** The mask of a group. White shows, and `outside` (0 to 1) counts beyond the picture. */
export type PsdMask = { picture?: PsdPicture; outside: number };

export type PsdNode = {
  /** The place in the file, counted from the back. The same file always gives the same numbers. */
  id: number;
  /**
   * The number that Photoshop gave to the layer. It stays when the layer moves or gets another
   * name. Missing in files that were processed before it was read, and where Photoshop wrote none.
   */
  photoshopId?: number;
  name: string;
  kind: PsdNodeKind;
  visible: boolean;
  /** Its place is locked in the file, like that of the background. */
  locked?: boolean;
  /** Opacity of the layer. Its picture already has it; for a group it is still to be applied. */
  opacity: number;
  blend: string;
  /** The soft edges are mixed with what is below in the way Photoshop does it for letters. */
  blendsAsText?: boolean;
  /** Drawn only where the first unclipped layer below it is. */
  clipped: boolean;
  /** The box of the layer, grown by its effects. */
  frame: Rect;
  /** Mask, effects and opacity are in the pixels. Missing when nothing of the layer can be seen. */
  picture?: PsdPicture;
  /**
   * Names the pixels of the layer itself, before mask, effects and opacity. Missing in files that
   * were processed before it was made.
   */
  source?: string;
  /**
   * The outline of the layer without its effects and opacity. Only there when other layers are
   * clipped to one whose picture has more in it than the layer itself.
   */
  shape?: PsdPicture;
  mask?: PsdMask;
  /** What Photoshop draws here and this app does not. */
  warnings: PsdWarning[];
  /** From back to front. */
  children?: PsdNode[];
};

export type PsdManifest = {
  /** Changes whenever the same file would give something else. */
  version: number;
  width: number;
  height: number;
  /** Whether the preview was stored by Photoshop or put together from the layers. */
  preview: 'photoshop' | 'approximate';
  layerCount: number;
  groupCount: number;
  warnings: PsdWarning[];
  /** From back to front. */
  children: PsdNode[];
};

/** Files that were processed for an earlier version are processed again when they are opened. */
export const MANIFEST_VERSION = 2;

/** The words of the text layers by the number of the layer. Empty for one without any. */
export type PsdTexts = Record<number, string>;

/** Changes whenever the same file would give other words. */
export const TEXTS_VERSION = 1;

/** The kinds of line breaks that Photoshop stores. People only see one. */
export const plainText = (stored: string): string =>
  stored.replace(/\r\n|[\r\u0003\u2028\u2029]/g, '\n');

const WARNINGS = {
  'inner-shadow': 'Inner shadow is not drawn',
  'inner-glow': 'Inner glow is not drawn',
  bevel: 'Bevel and emboss is not drawn',
  satin: 'Satin is not drawn',
  'pattern-overlay': 'Pattern overlay is not drawn',
  'gradient-style': 'Only linear gradient overlays are drawn',
  'stroke-fill': 'Only strokes with a plain color are drawn',
  'effect-detail': 'An effect uses a contour, noise or technique that is drawn in the standard way',
  'effect-order': 'Several effects of one kind may be stacked in another order',
  'effect-blend': 'The blend mode of an effect does not reach the layers below it',
  'blend-mode': 'The blend mode is not supported, so the layer is drawn as Normal',
  'pass-through': 'Layers in this group blend with the group only, not with what is below it',
  adjustment: 'Adjustment layers are not applied',
  'group-effects': 'Effects on a group are not drawn',
  'vector-mask': 'The vector mask is not applied',
  'mask-feather': 'The feather of the mask is not applied',
  'blend-if': 'Blend If ranges are not applied',
  knockout: 'Knockout is not applied',
  channels: 'Hidden color channels of this layer are drawn anyway',
  'clip-effects': 'Overlays of this layer are drawn below the layers clipped to it',
  fill: 'Gradient and pattern fill layers are not drawn',
  artboard: 'The background and edges of artboards are not drawn',
  'color-mode': 'The document is not RGB, so its colors are converted approximately',
  'color-profile':
    'The document has a color profile other than sRGB, so its colors may look different',
  'bit-depth': 'The document has more than 8 bits per channel and is reduced to 8',
} as const;

export type PsdWarning = keyof typeof WARNINGS;

export function warningText(warning: PsdWarning): string {
  return WARNINGS[warning];
}

/** Visits every node, from back to front, parents before their children. */
export function* walkNodes(
  nodes: readonly PsdNode[],
  parents: readonly PsdNode[] = [],
): Generator<{ node: PsdNode; parents: readonly PsdNode[] }> {
  for (const node of nodes) {
    yield { node, parents };
    if (node.children) yield* walkNodes(node.children, [...parents, node]);
  }
}

export function findNode(
  nodes: readonly PsdNode[],
  id: number,
): { node: PsdNode; parents: readonly PsdNode[] } | undefined {
  for (const found of walkNodes(nodes)) if (found.node.id === id) return found;
  return undefined;
}

/** Everything that is missing from what the node shows, including the visible layers inside it. */
export function warningsWithin(
  node: PsdNode,
  isVisible: (node: PsdNode) => boolean = (each) => each.visible,
): Set<PsdWarning> {
  const found = new Set(node.warnings);
  for (const child of node.children ?? [])
    if (isVisible(child))
      for (const warning of warningsWithin(child, isVisible)) found.add(warning);
  return found;
}
