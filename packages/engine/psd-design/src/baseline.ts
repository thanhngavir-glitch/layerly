import type { NodeProperties, NodeType } from '@design-studio/document';
import type { Matrix } from '@design-studio/geometry';
import type { PsdNodeKind } from '@design-studio/psd-io';

/** A text layer of the PSD whose words can be changed in the design file. */
export type PsdText = {
  /** The number that Photoshop gave to the layer. */
  id: number;
  /** What the words are called in the design file, where a copy keeps the names of its original. */
  key: string;
  name: string;
  text: string;
  /** The PostScript names of its fonts. */
  fonts: string[];
  /** Why its words cannot be changed. */
  reason?: string;
};

/** What the PSD does not take over from a layer, with the reason for the person who tries it. */
export type PsdLimits = Partial<Record<'name' | 'opacity' | 'locked' | 'move' | 'size', string>>;

/** One layer of the design file and what it stands for in the PSD, as they were last the same. */
export type PsdEntry = {
  /** The number that Photoshop gave to the layer, or to the one that a joined picture is named after. */
  id: number;
  /** What the layer of the design file calls it, which for a copy is the number of its original. */
  link: number;
  /** The layer of the design file. */
  node: string;
  /**
   * `merged` is one picture of several layers. `drawn` was made in the design file, where it can
   * be changed in every way, and is put into the PSD again each time.
   */
  kind: 'group' | 'layer' | 'merged' | 'drawn';
  layerKind: PsdNodeKind;
  /** The group it is in, by the number of Photoshop. */
  parent: number | null;
  /** All layers it stands for, in the order of the file. */
  members: number[];
  /** Those that are switched on and off with it. */
  shown: number[];
  visible: boolean;
  locked: boolean;
  /** The opacity that is in the picture already. That of the design file is applied on top. */
  opacity: number;
  texts: PsdText[];
  limits: PsdLimits;
  /** How many layers inside it cannot be seen in the design file. */
  leftOut: number;
  /**
   * How much the layer moved in the PSD since a picture of it was made, by the version that the
   * picture is of. So a picture that comes back by an undo still has the right place.
   */
  moved: Record<string, Matrix>;
  type: NodeType;
  /** What the design file said, without everything that is as it is by default. */
  properties: Partial<NodeProperties>;
  /** Of what was made in the design file: how it looked and where it was. */
  drawn?: { look: string; matrix: Matrix };
};

/** The layers in one group of the PSD, or directly in the document, from back to front. */
export type PsdSiblings = {
  parent: number | null;
  ids: number[];
  /** Those that are cut to the one below them. */
  clipped: number[];
};

/** What the design file and the PSD had in common last. Everything else is a change. */
export type Baseline = {
  /** The SHA-256 of the PSD. */
  hash: string;
  /** The layer of the design file that has everything in it. */
  frame: string;
  size: { width: number; height: number };
  frameProperties: Partial<NodeProperties>;
  /** Groups come before what is in them, and siblings from back to front. */
  entries: PsdEntry[];
  siblings: PsdSiblings[];
  /** The number of the background layer, below which nothing can be. */
  background?: number;
  /** Photoshop would lose track of its layer comps if a layer went away. */
  hasComps: boolean;
  /** Why nothing can be saved into this PSD. `look` tells then whether the design changed. */
  problem?: string;
  look?: string;
};

/** Names the version that a picture was made of. */
export const stampOf = (hash: string): string => hash.slice(0, 16);
