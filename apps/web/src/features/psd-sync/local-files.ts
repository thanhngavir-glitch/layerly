import { isComplete } from '@design-studio/psd-io';

type Mode = { mode: 'read' | 'readwrite' };
type Asking = {
  queryPermission(mode: Mode): Promise<PermissionState>;
  requestPermission(mode: Mode): Promise<PermissionState>;
};
/** What a program may do with one file on this computer. Only Chromium gives these out. */
export type LocalFile = Asking & {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(options?: { mode: 'exclusive' }): Promise<{
    write(content: Blob): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  isSameEntry(other: LocalFile): Promise<boolean>;
};
export type LocalFolder = Asking & {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<LocalFile | LocalFolder>;
  getFileHandle(name: string, options?: { create: boolean }): Promise<LocalFile>;
  getDirectoryHandle(name: string, options?: { create: boolean }): Promise<LocalFolder>;
  removeEntry(name: string): Promise<void>;
};

export type Pickers = {
  showOpenFilePicker(options: object): Promise<LocalFile[]>;
  showDirectoryPicker(options: object): Promise<LocalFolder>;
};
export const pickers = (): Pickers | undefined =>
  typeof window !== 'undefined' && 'showOpenFilePicker' in window && 'showDirectoryPicker' in window
    ? (window as unknown as Pickers)
    : undefined;

/** How a file looked when it was read, to notice changes without reading it again. */
export type Seen = { size: number; modified: number; hash: string };
export type Content = Seen & { bytes: Uint8Array<ArrayBuffer> };
export type Timing = { now(): number; wait(ms: number): Promise<void> };
export type Trouble =
  /** Another program is writing it right now. */
  | 'busy'
  | 'missing'
  /** Nobody is writing any more, and still it is not a whole Photoshop file. */
  | 'damaged';
export class LocalTrouble extends Error {
  constructor(readonly trouble: Trouble) {
    super(trouble);
  }
}

/** A file that was changed less than this ago may still be changing. */
const SETTLED_MS = 2000;
const STEP_MS = 500;
/** Photoshop deletes the old file before the new one gets its name. */
const GONE_STEPS = 6;
const MAX_STEPS = 20;

export async function sha256(content: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', content);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
export const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const nameOf = (error: unknown) => (error as { name?: string } | undefined)?.name;
export const isSame = (a: File, b: File | undefined) =>
  b !== undefined && a.size === b.size && a.lastModified === b.lastModified;
export const isUnchanged = ({ size, lastModified }: File, seen: Seen | undefined) =>
  seen !== undefined && seen.size === size && seen.modified === lastModified;

/**
 * Reads a file as a whole, after whoever is writing it is done. Programs write in many ways: into
 * the file bit by bit, or into another one that takes its place. In between it can be half there
 * or not there at all.
 */
export async function readContent(
  file: LocalFile,
  timing: Timing,
  mayBeEmpty = false,
): Promise<Content> {
  let trouble: Trouble = 'busy';
  let missing = 0;
  /** It was read and is not whole. Reading it again only helps after a change. */
  let damaged: File | undefined;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (step > 0) await timing.wait(STEP_MS);
    try {
      const before = await file.getFile();
      missing = 0;
      if (damaged && isSame(before, damaged)) continue;
      trouble = 'busy';
      if (Math.abs(timing.now() - before.lastModified) < SETTLED_MS) {
        await timing.wait(STEP_MS);
        if (!isSame(await file.getFile(), before)) continue;
      }
      const bytes = new Uint8Array(await before.arrayBuffer());
      if (!isSame(await file.getFile(), before) || bytes.length !== before.size) continue;
      if (!isComplete(bytes) && !(mayBeEmpty && bytes.length === 0)) {
        trouble = 'damaged';
        damaged = before;
        continue;
      }
      const { size, lastModified: modified } = before;
      return { size, modified, bytes, hash: await sha256(bytes) };
    } catch (error) {
      if (nameOf(error) === 'NotFoundError') {
        missing += 1;
        if (missing >= GONE_STEPS) throw new LocalTrouble('missing');
      } else if (nameOf(error) !== 'NotReadableError') throw error;
    }
  }
  throw new LocalTrouble(trouble);
}

/** The same without the content, and without reading a file that looks as it did before. */
export async function look(
  file: LocalFile,
  seen: Seen | undefined,
  timing: Timing,
  mayBeEmpty = false,
): Promise<Seen> {
  const now = seen && (await file.getFile().catch(() => undefined));
  if (now && isUnchanged(now, seen)) return seen;
  const { size, modified, hash } = await readContent(file, timing, mayBeEmpty);
  return { size, modified, hash };
}

/** Not the hidden and temporary files programs put next to them. */
export const isPhotoshopFile = (name: string) => /^[^.~].*\.ps[db]$/i.test(name);

/** All Photoshop files in a folder and the ones inside it, with the way to each. */
export async function findFiles(
  folder: LocalFolder,
  path: readonly string[] = [],
): Promise<{ file: LocalFile; path: string[] }[]> {
  const found: { file: LocalFile; path: string[] }[] = [];
  for await (const entry of folder.values()) {
    if (entry.kind === 'directory') {
      if (!entry.name.startsWith('.'))
        found.push(...(await findFiles(entry, [...path, entry.name])));
    } else if (isPhotoshopFile(entry.name))
      found.push({ file: entry, path: [...path, entry.name] });
  }
  return found.sort((a, b) => a.path.join('/').localeCompare(b.path.join('/')));
}

/** A name every system accepts for a file or folder. */
export function safeName(name: string): string {
  const text = name
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  return text || '_';
}
