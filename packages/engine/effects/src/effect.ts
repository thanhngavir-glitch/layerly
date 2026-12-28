/**
 * What an effect is made of: one animated picture, many pictures that follow each other, a Spine
 * skeleton, or files that are only kept, with an animated picture that shows what they do.
 */
export const EFFECT_KINDS = ['picture', 'sequence', 'spine', 'file'] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

/** What a file is for. Pictures of a sequence are in the order in which they are shown. */
export const FILE_ROLES = ['picture', 'frame', 'skeleton', 'atlas', 'page', 'attachment'] as const;
export type FileRole = (typeof FILE_ROLES)[number];

export type EffectFile = { role: FileRole; name: string; hash: string; size: number; type: string };

/**
 * The layer an effect stays with. The number that Photoshop gave to the layer survives a new
 * name. Files that were processed before it was read only have the names.
 */
export type Anchor = {
  side: 'above' | 'below';
  photoshopId?: number;
  /** From the outermost group to the layer. */
  path: string[];
  /** Counts layers with the same path, from the back. */
  nth: number;
};

/** Everything people change about an effect. */
export type EffectLook = {
  /** Where the pivot is, in pixels of the document, counted from its top left corner. */
  x: number;
  y: number;
  scale: number;
  /** In degrees, clockwise. */
  rotation: number;
  opacity: number;
  blend: 'normal' | 'additive';
  speed: number;
  isLoop: boolean;
  /** In seconds, before it starts for the first time. */
  delay: number;
  isHidden: boolean;
  /** Without one, the effect lies on top of everything. */
  anchor: Anchor | null;
  /** Among effects at the same place. A higher one lies in front. */
  order: number;
  /** Pictures in a second, for sequences. */
  fps: number;
  /** The last three are only for Spine. */
  animation: string | null;
  skin: string | null;
  isPremultiplied: boolean;
};

export const DEFAULT_LOOK: EffectLook = {
  ...{ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, blend: 'normal' },
  ...{ speed: 1, isLoop: true, delay: 0, isHidden: false, anchor: null, order: 0, fps: 24 },
  ...{ animation: null, skin: null, isPremultiplied: false },
};

export const LOOK_LIMITS = {
  place: 100_000,
  scale: { min: 0.01, max: 100 },
  speed: { min: 0.05, max: 20 },
  fps: { min: 1, max: 120 },
  delay: 600,
} as const;

/** What the files say about themselves. */
export type EffectFacts = {
  /**
   * The size without any scaling, in pixels, and where its top left corner is, seen from the
   * pivot. Pictures have their pivot in the middle, a skeleton at its own origin.
   */
  box: { x: number; y: number; width: number; height: number };
  /** Of pictures and sequences. */
  frames?: number;
  /** Of an animated picture that is played once, in seconds. */
  duration?: number;
  /** The version of Spine that wrote the skeleton. */
  spine?: string;
};

export type Effect = {
  id: string;
  kind: EffectKind;
  name: string;
  look: EffectLook;
  facts: EffectFacts;
  files: EffectFile[];
};

const MB = 1024 * 1024;
export const EFFECT_LIMITS = {
  /** Effects on one PSD. */
  effects: 100,
  /** Files of one effect. */
  files: 1000,
  /** Of an animated picture. */
  frames: 2000,
  /** Of one picture. */
  side: 8192,
  pixels: 4096 * 4096,
  /** All files of one effect together. */
  bytes: 500 * MB,
  bytesOf: {
    ...{ picture: 100 * MB, frame: 25 * MB, skeleton: 32 * MB },
    ...{ atlas: MB, page: 50 * MB, attachment: 300 * MB },
  } satisfies Record<FileRole, number>,
} as const;

/** Something about the files that people can do something about. The message is made to be read. */
export class EffectError extends Error {}
