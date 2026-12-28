import { safeFileName, UniqueNames, type PsdNode } from '@design-studio/psd-io';
import { layerBelow, placeEffects } from './anchor.js';
import type { Effect, EffectFile, FileRole } from './effect.js';
import { fileNameOf } from './spine-files.js';

export type PackedDocument = {
  name: string;
  width: number | null;
  height: number | null;
  /** Missing while the file is not processed. */
  layers?: readonly PsdNode[];
};
export type PackedFile = EffectFile & { path: string };

/** Written into every archive, so that nobody has to guess what a number means. */
const UNITS = {
  origin: 'The top left corner of the document',
  axes: 'x grows to the right, y grows downwards',
  position: 'Pixels of the document, where the pivot of the effect lies',
  pivot:
    'Pixels at the original size, from the top left corner of the effect. The middle of a picture, and the origin of a Spine skeleton',
  originalSize: 'Pixels without the scale. For Spine it is the box that is written in the skeleton',
  size: 'Pixels of the document, with the scale and without the rotation',
  scale: '1 is the original size. It is the same in both directions',
  rotation: 'Degrees, clockwise, around the pivot',
  opacity: 'From 0 to 1',
  speed: '1 is the original speed',
  time: 'Seconds. The delay comes once, before the effect starts for the first time',
  drawingOrder: 'From back to front. 1 lies furthest back',
  layerBelow: 'The next layer below the effect, as names from the outermost group to the layer',
};
const ROLE_NAMES: Record<FileRole, string> = {
  ...{ picture: 'animated picture', frame: 'frame', skeleton: 'skeleton', atlas: 'atlas' },
  ...{ page: 'atlas page', attachment: 'original' },
};

const round = (value: number) => Math.round(value * 1000) / 1000 || 0;
/** An atlas names its pictures, so names only change where a system could not store them. */
const safeName = ({ name }: EffectFile) => safeFileName(fileNameOf(name), 'File');

/**
 * Gives the files of some of the effects a safe place in an archive, and describes how they are
 * put on the document, so that they can be built again somewhere else.
 */
export function packEffects(
  { layers, ...document }: PackedDocument,
  all: readonly Effect[],
  wanted: ReadonlySet<string> = new Set(all.map(({ id }) => id)),
): { files: PackedFile[]; description: object } {
  const folders = new UniqueNames();
  const files: PackedFile[] = [];
  const placed = placeEffects(layers ?? [], all).filter(({ effect }) => wanted.has(effect.id));
  const effects = placed.map(({ effect, slot, isLost }, index) => {
    const { kind, name, look, facts } = effect;
    const { box } = facts;
    const folder = folders.take(safeFileName(name, 'Effect'));
    const names = new UniqueNames();
    const own = effect.files.map((file) => ({ ...file, path: names.take(safeName(file), folder) }));
    files.push(...own);
    return {
      ...{ name, kind },
      files: own.map(({ role, path }) => ({ role: ROLE_NAMES[role], path })),
      drawingOrder: index + 1,
      layerBelow: layers ? layerBelow(layers, slot) : null,
      tiedTo: look.anchor && {
        ...{ side: look.anchor.side, layer: look.anchor.path },
        isMissing: layers ? isLost : null,
      },
      position: { x: round(look.x), y: round(look.y) },
      pivot: { x: round(-box.x), y: round(-box.y) },
      originalSize: { width: round(box.width), height: round(box.height) },
      size: { width: round(box.width * look.scale), height: round(box.height * look.scale) },
      ...{ scale: look.scale, rotation: look.rotation, opacity: look.opacity },
      ...{ blending: look.blend, speed: look.speed, loop: look.isLoop, delay: look.delay },
      hidden: look.isHidden,
      ...(facts.frames !== undefined && { frames: facts.frames }),
      ...(facts.duration !== undefined && { duration: round(facts.duration) }),
      ...(kind === 'sequence' && {
        ...{ framesPerSecond: look.fps, duration: round((facts.frames ?? 0) / look.fps) },
      }),
      ...(kind === 'spine' && {
        ...{ spineVersion: facts.spine, animation: look.animation, skin: look.skin },
        premultipliedAlpha: look.isPremultiplied,
      }),
    };
  });
  const description = { format: 'layerly-effects', version: 1, document, units: UNITS, effects };
  return { files, description };
}
