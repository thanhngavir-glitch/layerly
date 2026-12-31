import { safeFileName, UniqueNames, type PsdNode } from '@design-studio/psd-io';
import { layerBelow, placeEffects } from './anchor.js';
import type { Effect, EffectFile, FileRole } from './effect.js';
import { ATLAS_FILE, fileNameOf, JSON_FILE, SKELETON_FILE } from './spine-files.js';

export type PackedDocument = {
  name: string;
  width: number | null;
  height: number | null;
  /** Missing while the file is not processed. */
  layers?: readonly PsdNode[];
};
export type PackedFile = EffectFile & { path: string };

/** Says where the effects belong. It is left out when an archive is dropped into the app again. */
export const PLACEMENT_FILE = 'placement.txt';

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
// shortcut: goes by the name, so JSON that is called .skel is not noticed. Read its first byte if that happens.
export const isJsonSkeleton = ({ role, name }: Pick<EffectFile, 'role' | 'name'>): boolean =>
  role === 'skeleton' && JSON_FILE.test(name);

/** An atlas names its pictures, so their names only change where a system could not store them. */
function nameInArchive(file: EffectFile): string {
  const name = fileNameOf(file.name);
  // The ending comes last, so that a long name cannot lose it.
  if (file.role === 'atlas') return `${safeFileName(name.replace(ATLAS_FILE, ''), 'File')}.atlas`;
  if (file.role === 'skeleton' && !isJsonSkeleton(file))
    return `${safeFileName(name.replace(SKELETON_FILE, ''), 'File')}.skel`;
  return safeFileName(name, 'File');
}

/**
 * Gives the files of some of the effects a safe place in an archive, and describes how they are
 * put on the document, so that they can be built again somewhere else.
 */
export function packEffects(
  { layers, ...document }: PackedDocument,
  all: readonly Effect[],
  wanted: ReadonlySet<string> = new Set(all.map(({ id }) => id)),
) {
  const folders = new UniqueNames();
  folders.take(PLACEMENT_FILE);
  const files: PackedFile[] = [];
  const placed = placeEffects(layers ?? [], all).filter(({ effect }) => wanted.has(effect.id));
  const effects = placed.map(({ effect, slot, isLost }, index) => {
    const { kind, name, look, facts } = effect;
    const { box } = facts;
    const folder = folders.take(safeFileName(name, 'Effect'));
    const names = new UniqueNames();
    const own = effect.files.map((file) => ({
      ...file,
      path: names.take(nameInArchive(file), folder),
    }));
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
      ...(effect.files.some(isJsonSkeleton) && {
        note: 'Spine only gave JSON for this skeleton, so there is no .skel file. Export it from Spine as binary to get one.',
      }),
    };
  });
  return { files, description: { document, effects } };
}

const labelOf = (key: string) =>
  key
    .replace(/^./, (first) => first.toUpperCase())
    .replace(/\B[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);

function valueOf(value: unknown): string {
  if (value === null) return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  // Names of layers can have any character in them, also line breaks.
  if (Array.isArray(value)) return value.map((name) => JSON.stringify(name)).join(' > ');
  if (typeof value === 'object')
    return Object.entries(value)
      .map(([key, inner]) => `${key} ${valueOf(inner)}`)
      .join(', ');
  return String(value).replace(/\s+/g, ' ');
}
const linesOf = (facts: object) =>
  Object.entries(facts).map(([key, value]) => `  ${labelOf(key)}: ${valueOf(value)}`);

/** The description for people to read. */
export function placementText({
  document,
  effects,
}: ReturnType<typeof packEffects>['description']): string {
  return [
    'Where the effects belong on the document',
    ...['', 'Document', ...linesOf(document)],
    ...effects.flatMap(({ name, files, ...facts }) => [
      ...['', `Effect: ${valueOf(name)}`, ...linesOf(facts), '  Files:'],
      ...files.map(({ role, path }) => `    ${path} (${role})`),
    ]),
    ...['', 'What the values mean', ...linesOf(UNITS), ''],
  ].join('\n');
}
