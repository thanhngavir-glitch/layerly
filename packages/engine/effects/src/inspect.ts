import {
  checkSize,
  pictureType,
  pngSize,
  readAnimatedPicture,
  type Size,
} from './animated-picture.js';
import {
  EFFECT_LIMITS,
  EffectError,
  type EffectFacts,
  type EffectKind,
  type FileRole,
} from './effect.js';
import { isSameFile, readAtlasInfo, readSkeletonInfo, runtimeFor } from './spine-files.js';

/** A file that is checked, wherever it is. */
export type FileToInspect = {
  role: FileRole;
  name: string;
  size: number;
  /** Reads the beginning, or all of it. */
  read(length?: number): Promise<Uint8Array>;
};

const HEAD = 32;
const AT_ONCE = 8;
const ROLES: Record<EffectKind, readonly FileRole[]> = {
  picture: ['picture'],
  sequence: ['frame'],
  spine: ['skeleton', 'atlas', 'page'],
  file: ['picture', 'attachment'],
};
const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;
const centered = ({ width, height }: Size) => ({ x: -width / 2, y: -height / 2, width, height });

/**
 * Checks that the files make up an effect of this kind and finds out how large it is. Browsers do
 * it before they send anything, and the server does it again, because it cannot rely on them.
 */
export async function inspectEffect(
  kind: EffectKind,
  files: readonly FileToInspect[],
): Promise<EffectFacts> {
  checkFiles(kind, files);
  const of = (role: FileRole) => files.filter((file) => file.role === role);
  const one = (role: FileRole, missing: string) => {
    const [first, second] = of(role);
    if (!first) throw new EffectError(missing);
    if (second) throw new EffectError(`“${second.name}” is one file too many for one effect.`);
    return first;
  };
  switch (kind) {
    case 'sequence':
      return inspectSequence(files);
    case 'spine':
      return inspectSpine(
        one('skeleton', 'The skeleton is missing (.skel or .json).'),
        one('atlas', 'The atlas of the skeleton is missing (.atlas).'),
        of('page'),
      );
    case 'picture':
      return inspectPicture(one('picture', 'The animated picture is missing.'));
    case 'file':
      if (of('attachment').length === 0) throw new EffectError('There is no file to keep.');
      return inspectPicture(
        one(
          'picture',
          'This file cannot be played here. Add an animated picture (WebP, GIF or APNG) that shows what it looks like.',
        ),
      );
  }
}

function checkFiles(kind: EffectKind, files: readonly FileToInspect[]): void {
  const { bytes, bytesOf, files: most } = EFFECT_LIMITS;
  if (files.length === 0) throw new EffectError('There are no files.');
  if (files.length > most) throw new EffectError(`An effect can have up to ${most} files.`);
  for (const { name, role, size } of files) {
    if (!ROLES[kind].includes(role))
      throw new EffectError(`“${name}” does not belong to this effect.`);
    if (size === 0) throw new EffectError(`“${name}” is empty.`);
    if (size > bytesOf[role])
      throw new EffectError(
        `“${name}” is too large. It can have up to ${megabytes(bytesOf[role])}.`,
      );
  }
  if (files.reduce((sum, { size }) => sum + size, 0) > bytes)
    throw new EffectError(`The files of an effect can have up to ${megabytes(bytes)} together.`);
}

/** Says which file it is about. */
async function explained<T>(name: string, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof EffectError)) throw error;
    throw new EffectError(`“${name}”: ${error.message}`);
  }
}

async function inspectPicture(picture: FileToInspect): Promise<EffectFacts> {
  const bytes = await picture.read();
  const animation = await explained(picture.name, () => readAnimatedPicture(bytes));
  const { frames } = animation;
  if (frames.length < 2)
    throw new EffectError(
      `“${picture.name}” is not animated. Pictures of a sequence have to be added together, as PNG files.`,
    );
  const duration = frames.reduce((sum, frame) => sum + frame.duration, 0) / 1000;
  return { box: centered(animation), frames: frames.length, duration };
}

async function inspectSequence(files: readonly FileToInspect[]): Promise<EffectFacts> {
  if (files.length < 2)
    throw new EffectError('A sequence needs at least two PNG files. Add all of them together.');
  const sizes = new Map<FileToInspect, Size>();
  await each(files, async (file) => {
    const size = pngSize(await file.read(HEAD));
    if (!size) throw new EffectError(`“${file.name}” is not a PNG picture.`);
    await explained(file.name, () => checkSize(size));
    sizes.set(file, size);
  });
  const first = sizes.get(files[0]!)!;
  const other = files.find((file) => {
    const { width, height } = sizes.get(file)!;
    return width !== first.width || height !== first.height;
  });
  if (other)
    throw new EffectError(
      `“${other.name}” has another size than “${files[0]!.name}”. All pictures of a sequence need the same one.`,
    );
  return { box: centered(first), frames: files.length };
}

async function inspectSpine(
  skeleton: FileToInspect,
  atlas: FileToInspect,
  pages: readonly FileToInspect[],
): Promise<EffectFacts> {
  const bytes = await skeleton.read();
  const { version, box } = await explained(skeleton.name, () => {
    const info = readSkeletonInfo(bytes);
    runtimeFor(info.version);
    return info;
  });
  const text = new TextDecoder().decode(await atlas.read());
  const { pages: needed } = await explained(atlas.name, () => readAtlasInfo(text));
  const missing = needed.filter(({ name }) => !pages.some((page) => isSameFile(page.name, name)));
  if (missing.length > 0) {
    const names = missing.map(({ name }) => name).join(', ');
    throw new EffectError(
      missing.length === 1
        ? `The atlas needs the picture ${names}, which is not there. Add it together with the other files.`
        : `The atlas needs these pictures, which are not there: ${names}. Add them together with the other files.`,
    );
  }
  const foreign = pages.find((page) => !needed.some(({ name }) => isSameFile(page.name, name)));
  if (foreign) throw new EffectError(`“${foreign.name}” is not part of the atlas.`);
  for (const page of needed) await explained(page.name, () => checkSize(page));
  await each(pages, async (page) => {
    const type = pictureType(await page.read(HEAD));
    if (!type || type === 'image/gif')
      throw new EffectError(`“${page.name}” is not a picture that Spine can use.`);
  });
  // Spine counts upwards, the document downwards.
  return { box: { ...box, y: -(box.y + box.height) || 0 }, spine: version };
}

async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  for (let at = 0; at < items.length; at += AT_ONCE)
    await Promise.all(items.slice(at, at + AT_ONCE).map(work));
}
