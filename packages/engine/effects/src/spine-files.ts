import { EffectError } from './effect.js';

export type SkeletonInfo = {
  /** As it is written in the file, for example 3.8.99. */
  version: string;
  isBinary: boolean;
  /** The box around the skeleton as it was drawn, with y going up. Zeros when it is not known. */
  box: { x: number; y: number; width: number; height: number };
};
export type AtlasPage = { name: string; width: number; height: number };
export type AtlasInfo = {
  pages: AtlasPage[];
  /** Only newer versions of Spine write it down. */
  isPremultiplied: boolean;
};

export const SPINE_RUNTIMES = ['3.8', '4.2'] as const;
export type SpineRuntime = (typeof SPINE_RUNTIMES)[number];

const VERSION = /^\d+\.\d+(\.\d+)*(-[\w.]+)?$/;

/** What can play a skeleton of this version. Files of other versions are built differently. */
export function runtimeFor(version: string): SpineRuntime {
  const runtime = SPINE_RUNTIMES.find((known) => `${version}.`.startsWith(`${known}.`));
  if (runtime) return runtime;
  throw new EffectError(
    `This skeleton was exported from Spine ${version}. Only ${SPINE_RUNTIMES.join(' and ')} can be played here, so export it again with one of these versions.`,
  );
}

/** Reads the version and the size of a skeleton, which are at its beginning. */
export function readSkeletonInfo(bytes: Uint8Array): SkeletonInfo {
  const text = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
  const info = text.startsWith('{')
    ? readJson(bytes)
    : (readBinary(bytes, true) ?? readBinary(bytes, false));
  if (info) return info;
  throw new EffectError(
    'This is not a Spine skeleton. Export it from Spine as binary (.skel) or JSON (.json).',
  );
}

const finite = (value: unknown) => (Number.isFinite(value) ? (value as number) : 0);
const boxOf = (x: unknown, y: unknown, width: unknown, height: unknown) => ({
  ...{ x: finite(x), y: finite(y) },
  ...{ width: Math.max(0, finite(width)), height: Math.max(0, finite(height)) },
});

function readJson(bytes: Uint8Array): SkeletonInfo | undefined {
  let content: { skeleton?: Record<string, unknown>; bones?: unknown };
  try {
    content = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new EffectError('The JSON file is damaged or not complete.');
  }
  const { spine: version, x, y, width, height } = content.skeleton ?? {};
  if (typeof version !== 'string' || !VERSION.test(version) || !Array.isArray(content.bones))
    return undefined;
  return { version, isBinary: false, box: boxOf(x, y, width, height) };
}

/** Since 4.0 the file starts with a number instead of a text, before the version. */
function readBinary(bytes: Uint8Array, isNew: boolean): SkeletonInfo | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const readText = () => {
    let length = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = view.getUint8(at);
      at += 1;
      length |= (byte & 127) << shift;
      if (byte < 128) break;
    }
    // One more than there are, so that a missing text is not the same as an empty one.
    const count = Math.max(0, length - 1);
    at += count;
    return new TextDecoder().decode(bytes.subarray(at - count, at));
  };
  try {
    if (isNew) at = 8;
    else readText();
    const version = readText();
    if (!VERSION.test(version)) return undefined;
    const [x, y, width, height] = [0, 4, 8, 12].map((offset) => view.getFloat32(at + offset));
    return { version, isBinary: true, box: boxOf(x, y, width, height) };
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/** Finds the pictures that an atlas needs. Each of them begins a block of its own. */
export function readAtlasInfo(text: string): AtlasInfo {
  const blocks = text
    .replace(/^\ufeff/, '')
    .split(/(?:\r?\n|\r)[ \t]*(?:\r?\n|\r)/)
    .map((block) =>
      block
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    )
    .filter((lines) => lines.length > 0);
  const pages = blocks.map(([name = '', ...lines]) => {
    const size = lines.map((line) => /^size:\s*(\d+)\s*,\s*(\d+)$/.exec(line)).find(Boolean);
    return { name, width: Number(size?.[1] ?? 0), height: Number(size?.[2] ?? 0) };
  });
  if (pages.length === 0 || pages.some(({ name, width }) => width === 0 || name.includes(':')))
    throw new EffectError(
      'This is not an atlas from Spine. Export it again together with the skeleton.',
    );
  return {
    pages,
    isPremultiplied: blocks.some(
      (lines) => lines.includes('pma: true') || lines.includes('pma:true'),
    ),
  };
}

/** Endings that Spine and game engines give to the same files. */
export const SKELETON_FILE = /\.skel(\.bytes|\.txt)?$/i;
export const ATLAS_FILE = /\.atlas(\.bytes|\.txt)?$/i;
export const JSON_FILE = /\.json$/i;

/** Only the last part, because the files of an effect are kept side by side. */
export const fileNameOf = (path: string): string => path.split(/[/\\]/).at(-1)!;

const plain = (name: string) => fileNameOf(name).normalize('NFC').toLowerCase();
/** Whether a file is the picture that an atlas asks for. */
export const isSameFile = (name: string, other: string): boolean => plain(name) === plain(other);
