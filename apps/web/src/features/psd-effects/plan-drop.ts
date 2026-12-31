import {
  ATLAS_FILE,
  EffectError,
  fileNameOf,
  inspectEffect,
  isAnimated,
  isSameFile,
  JSON_FILE,
  pictureType,
  PLACEMENT_FILE,
  readAtlasInfo,
  SKELETON_FILE,
  type EffectFacts,
  type EffectKind,
  type FileRole,
} from '@design-studio/effects';

/** A file on this computer, and the folder it was dropped with. */
export type DroppedFile = { file: File; folder: string };
export type DraftFile = { role: FileRole; name: string; file: File };
/** What some of the dropped files make up. With a problem it cannot be added like this. */
export type EffectDraft = {
  kind: EffectKind;
  name: string;
  files: DraftFile[];
  facts?: EffectFacts;
  problem?: string;
};

/** Files that systems and game engines leave next to others. */
const LEFTOVERS = /^(\.|thumbs\.db$|desktop\.ini$)|\.meta$/i;
/** Whether a PNG is animated is written in front of its pixels. */
const HEAD_BYTES = 64 * 1024;
/** `glow_012`, `glow (12)` and `12` are parts of a sequence. */
const NUMBER = /\(?(\d+)\)?$/;

const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());
/** The name without its endings, as it is shown. */
const stemOf = (name: string) =>
  fileNameOf(name)
    .replace(SKELETON_FILE, '')
    .replace(ATLAS_FILE, '')
    .replace(/\.[^.]+$/, '') || name;
const plain = (name: string) => stemOf(name).normalize('NFC').toLowerCase();

/** Checks a draft in the same way as the server does, and says what is wrong with it. */
export async function checkDraft({ kind, name, files }: EffectDraft): Promise<EffectDraft> {
  const draft = { kind, name, files };
  try {
    const checked = files.map(({ role, name: title, file }) => ({
      ...{ role, name: title, size: file.size },
      read: (length?: number) => bytesOf(length === undefined ? file : file.slice(0, length)),
    }));
    return { ...draft, facts: await inspectEffect(kind, checked) };
  } catch (error) {
    if (error instanceof EffectError) return { ...draft, problem: error.message };
    return { ...draft, problem: 'The files could not be read. Try to add them again.' };
  }
}

/** Finds out which effects are in a heap of files. */
export async function planDrop(dropped: readonly DroppedFile[]): Promise<EffectDraft[]> {
  const files = dropped.filter(
    ({ file }) => !LEFTOVERS.test(file.name) && file.name !== PLACEMENT_FILE,
  );
  const left = new Set(files);
  const take = (role: FileRole, one: DroppedFile): DraftFile => {
    left.delete(one);
    return { role, name: one.file.name, file: one.file };
  };
  const drafts = await planSpine(files, take);

  const moving: DroppedFile[] = [];
  const still: DroppedFile[] = [];
  const others: DroppedFile[] = [];
  const heads = await Promise.all(
    [...left].map(async (one) => ({
      one,
      head: await bytesOf(one.file.slice(0, HEAD_BYTES)).catch(() => new Uint8Array()),
    })),
  );
  for (const { one, head } of heads)
    if (!pictureType(head)) others.push(one);
    else (isAnimated(head) ? moving : still).push(one);

  for (const other of others) {
    const isOnly = others.length === 1 && moving.length === 1;
    const preview = isOnly
      ? moving[0]
      : moving.find(({ file }) => plain(file.name) === plain(other.file.name));
    const own = [take('attachment', other), ...(preview ? [take('picture', preview)] : [])];
    drafts.push({ kind: 'file', name: stemOf(other.file.name), files: own });
  }
  for (const one of moving)
    if (left.has(one))
      drafts.push({ kind: 'picture', name: stemOf(one.file.name), files: [take('picture', one)] });
  for (const [name, frames] of sequencesIn(still)) {
    const [first, second] = frames;
    if (second)
      drafts.push({ kind: 'sequence', name, files: frames.map((one) => take('frame', one)) });
    else
      drafts.push({
        ...{ kind: 'picture', name: stemOf(first!.file.name) },
        files: [take('picture', first!)],
      });
  }
  return Promise.all(drafts.map(checkDraft));
}

/** Puts skeletons together with their atlas and its pictures. Several can share an atlas. */
async function planSpine(
  files: readonly DroppedFile[],
  take: (role: FileRole, one: DroppedFile) => DraftFile,
): Promise<EffectDraft[]> {
  const atlases = files.filter(({ file }) => ATLAS_FILE.test(file.name));
  const skeletons = files.filter(
    ({ file, folder }) =>
      SKELETON_FILE.test(file.name) ||
      // Other JSON files are common, so one needs an atlas next to it.
      (JSON_FILE.test(file.name) && atlases.some((atlas) => atlas.folder === folder)),
  );
  const atlasOf = ({ file, folder }: DroppedFile) => {
    const near = atlases.filter((atlas) => atlas.folder === folder);
    const same = near.find((atlas) => plain(atlas.file.name) === plain(file.name));
    if (same) return same;
    const possible = near.length > 0 ? near : atlases;
    return possible.length === 1 ? possible[0] : undefined;
  };
  const withPages = async (atlas: DroppedFile) => [
    take('atlas', atlas),
    ...(await pagesOf(atlas, files)).map((page) => take('page', page)),
  ];
  const drafts: EffectDraft[] = [];
  const used = new Set<DroppedFile>();
  for (const skeleton of skeletons) {
    const atlas = atlasOf(skeleton);
    if (atlas) used.add(atlas);
    const own = [take('skeleton', skeleton), ...(atlas ? await withPages(atlas) : [])];
    drafts.push({ kind: 'spine', name: stemOf(skeleton.file.name), files: own });
  }
  for (const atlas of atlases)
    if (!used.has(atlas))
      drafts.push({
        ...{ kind: 'spine', name: stemOf(atlas.file.name) },
        files: await withPages(atlas),
      });
  return drafts;
}

/** The pictures an atlas asks for, from its own folder if they are there. */
async function pagesOf(
  { file, folder }: DroppedFile,
  files: readonly DroppedFile[],
): Promise<DroppedFile[]> {
  try {
    return readAtlasInfo(await file.text()).pages.flatMap(({ name }) => {
      const found = files.filter((other) => isSameFile(other.file.name, name));
      return found.find((other) => other.folder === folder) ?? found[0] ?? [];
    });
  } catch {
    // The check says what is wrong with it.
    return [];
  }
}

/** Pictures that only differ in their number, in the order of the numbers. */
function sequencesIn(pictures: readonly DroppedFile[]): [name: string, DroppedFile[]][] {
  const groups = new Map<string, { name: string; frames: { at: number; one: DroppedFile }[] }>();
  for (const one of pictures) {
    const stem = stemOf(one.file.name);
    const number = NUMBER.exec(stem)?.[1];
    const start = number === undefined ? stem : stem.replace(NUMBER, '').replace(/[\s_.-]+$/, '');
    const key = JSON.stringify([one.folder, start, number === undefined]);
    const name = start || fileNameOf(one.folder) || 'Sequence';
    const group = groups.get(key) ?? { name, frames: [] };
    group.frames.push({ at: Number(number ?? 0), one });
    groups.set(key, group);
  }
  return [...groups.values()].map(({ name, frames }) => [
    name,
    frames.sort((a, b) => a.at - b.at).map(({ one }) => one),
  ]);
}

/** Everything that was dropped, with what is inside of folders. */
export async function filesOf(transfer: DataTransfer): Promise<DroppedFile[]> {
  // The list is empty as soon as this function waits for something.
  const found = [...transfer.items]
    .filter(({ kind }) => kind === 'file')
    .map((item) => {
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) return inFolder(entry as FileSystemDirectoryEntry);
      const file = item.getAsFile();
      return file ? [{ file, folder: '' }] : [];
    });
  return (await Promise.all(found)).flat();
}

async function inFolder(folder: FileSystemDirectoryEntry): Promise<DroppedFile[]> {
  const reader = folder.createReader();
  const read = () => new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
  const entries: FileSystemEntry[] = [];
  // It gives a part of them each time.
  for (let more = await read(); more.length > 0; more = await read()) entries.push(...more);
  const found = await Promise.all(
    entries.map(async (entry) => {
      if (entry.isDirectory) return inFolder(entry as FileSystemDirectoryEntry);
      const file = await new Promise<File>((done, fail) =>
        (entry as FileSystemFileEntry).file(done, fail),
      );
      return [{ file, folder: folder.fullPath }];
    }),
  );
  return found.flat();
}
