/** The corners of triangles, in the measures of the document, seen from the pivot. */
export type SpineShape = {
  kind: 'shape';
  positions: Float32Array;
  /** Shares of the picture, from its top left corner. */
  uvs: ArrayLike<number>;
  triangles: ArrayLike<number>;
  /** Red, green, blue and opacity, from 0 to 1. */
  color: readonly [number, number, number, number];
  /** What black becomes, where an artist has set that. */
  dark?: readonly [number, number, number];
  /** The name of the picture in the atlas. */
  page: string;
  blend: 'normal' | 'additive' | 'multiply' | 'screen';
};
export type SpinePart =
  | SpineShape
  /** Only what is inside of this outline is seen, until `unclip`. */
  | { kind: 'clip'; outline: Float32Array }
  | { kind: 'unclip' };

export type SpineAnimation = { name: string; duration: number };
/** One skeleton that can be put into any pose. Several effects can come from one model. */
export interface SpineFigure {
  setSkin(name: string | null): void;
  /** Goes to a moment of an animation, in seconds. Without one it stands as it was drawn. */
  pose(animation: string | null, time: number, isLoop: boolean): void;
  /** What is drawn one after the other, from back to front. */
  parts(): Generator<SpinePart>;
}
export interface SpineModel {
  animations: readonly SpineAnimation[];
  skins: readonly string[];
  /** The skin to begin with: many files have nothing in the one that is called “default”. */
  firstSkin: string | null;
  newFigure(): SpineFigure;
}
export type SpineSource = { skeleton: Uint8Array<ArrayBuffer>; isBinary: boolean; atlas: string };

/**
 * What the runtimes of both versions have in common. Everything else that is different between
 * them is in their own files.
 */
export type SpineRuntimeParts = {
  newSkeleton(data: any): any;
  isRegion(attachment: any): boolean;
  isMesh(attachment: any): boolean;
  isClip(attachment: any): boolean;
  /** Places everything after bones were moved. `passed` is the time since the last pose. */
  update(skeleton: any, passed: number | undefined): void;
  regionCorners(attachment: any, slot: any, to: Float32Array): void;
  applyFrom: { blend: number; direction: number };
};

const QUAD = [0, 1, 2, 2, 3, 0];
const BLENDS = ['normal', 'additive', 'multiply', 'screen'] as const;

export function createModel(data: any, runtime: SpineRuntimeParts): SpineModel {
  const skins: string[] = data.skins.map(({ name }: { name: string }) => name);
  const isEmpty = (skin: any) => skin.getAttachments().length === 0;
  const filled = data.skins.find((skin: any) => !isEmpty(skin));
  return {
    animations: data.animations.map(({ name, duration }: SpineAnimation) => ({ name, duration })),
    skins,
    firstSkin: filled?.name ?? skins[0] ?? null,
    newFigure: () => createFigure(data, runtime),
  };
}

function createFigure(data: any, runtime: SpineRuntimeParts): SpineFigure {
  const skeleton = runtime.newSkeleton(data);
  let skin: string | null | undefined;
  let last: { animation: string | null; time: number } | undefined;
  return {
    setSkin: (name) => {
      if (skin === name) return;
      skin = name;
      const found = name === null ? null : data.findSkin(name);
      skeleton.setSkin(found ?? data.defaultSkin ?? null);
      last = undefined;
    },
    pose: (name, time, isLoop) => {
      skeleton.setToSetupPose();
      const animation = name === null ? null : data.findAnimation(name);
      const { blend, direction } = runtime.applyFrom;
      // From the pose it was drawn in, any moment can be reached at once.
      animation?.apply(skeleton, time, time, isLoop, null, 1, blend, direction);
      const isNext = last !== undefined && last.animation === name && time >= last.time;
      runtime.update(skeleton, isNext ? time - last!.time : undefined);
      last = { animation: name, time };
    },
    parts: () => partsOf(skeleton, runtime),
  };
}

function* partsOf(skeleton: any, runtime: SpineRuntimeParts): Generator<SpinePart> {
  let clipEnd: any;
  for (const slot of skeleton.drawOrder) {
    const attachment = slot.bone.active ? slot.getAttachment() : null;
    if (attachment && runtime.isClip(attachment) && !clipEnd) {
      const outline = new Float32Array(attachment.worldVerticesLength);
      attachment.computeWorldVertices(slot, 0, outline.length, outline, 0, 2);
      clipEnd = attachment.endSlot ?? true;
      yield { kind: 'clip', outline };
      continue;
    }
    const shape = attachment && shapeOf(slot, attachment, runtime);
    if (shape && shape.color[3] > 0) yield shape;
    if (clipEnd && clipEnd === slot.data) {
      clipEnd = undefined;
      yield { kind: 'unclip' };
    }
  }
  if (clipEnd) yield { kind: 'unclip' };
}

function shapeOf(slot: any, attachment: any, runtime: SpineRuntimeParts): SpineShape | undefined {
  let positions: Float32Array;
  let triangles: ArrayLike<number>;
  if (runtime.isRegion(attachment)) {
    positions = new Float32Array(8);
    triangles = QUAD;
    runtime.regionCorners(attachment, slot, positions);
  } else if (runtime.isMesh(attachment)) {
    positions = new Float32Array(attachment.worldVerticesLength);
    triangles = attachment.triangles;
    attachment.computeWorldVertices(slot, 0, positions.length, positions, 0, 2);
  } else return undefined;
  const { color: all } = slot.bone.skeleton;
  const [own, mine] = [slot.color, attachment.color];
  const dark = slot.darkColor;
  return {
    ...{ kind: 'shape', positions, uvs: attachment.uvs, triangles },
    color: [
      ...([all.r * own.r * mine.r, all.g * own.g * mine.g, all.b * own.b * mine.b] as const),
      all.a * own.a * mine.a,
    ],
    ...(dark && { dark: [dark.r, dark.g, dark.b] as const }),
    page: attachment.region.page.name,
    blend: BLENDS[slot.data.blendMode] ?? 'normal',
  };
}
