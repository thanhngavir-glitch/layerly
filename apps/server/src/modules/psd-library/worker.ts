/** Runs in a process of its own, so that a harmful file can only take that one down. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  findNode,
  fingerprint,
  originOf,
  walkNodes,
  type Fingerprint,
  type Pixels,
  type PsdManifest,
  type PsdNode,
} from '@design-studio/psd-io';
import { openPsd, PsdError, type PsdLimits, type PsdSource } from '@design-studio/psd-io/read';
import { composeArea, composeNode, convertPsd, toImage } from '@design-studio/psd-render';
import { loadCanvasKit } from '@design-studio/psd-render/node';
import sharp, { type Sharp } from 'sharp';
import { MANIFEST_FILE } from './storage.js';

export type WorkerTask =
  | { type: 'convert'; source: string; folder: string; limits: PsdLimits }
  | { type: 'group'; folder: string; nodeId: number; target: string }
  | { type: 'fingerprint'; source: string }
  | {
      type: 'origin';
      folder: string;
      saved: string;
      current: string;
      older: string[];
      /** Of older versions whose content is gone. */
      remembered: StoredFingerprint[];
    };
export type StoredFingerprint = Pick<Fingerprint, 'states'> & { facts: Record<string, string> };
export type WorkerLayer = {
  nodeId: number;
  parentId: number | null;
  name: string;
  kind: string;
  pictureHash: string | null;
};
export type Converted = Pick<PsdManifest, 'width' | 'height' | 'layerCount' | 'groupCount'> & {
  layers: WorkerLayer[];
};
/** `isEmpty` means that there is nothing to see in the group. */
export type ComposedGroup = { isEmpty: boolean };
export type FoundOrigin = { isCurrent: boolean };
export type WorkerReply<T> = { result: T } | { error: string; isExpected: boolean };

const PREVIEW_SIZE = 2048;
const THUMBNAIL_SIZE = 512;

// Several threads would only take processor time away from the people who are editing.
sharp.concurrency(1);
sharp.cache(false);

const raw = ({ width, height, data }: Pixels) =>
  sharp(data, { raw: { width, height, channels: 4 }, limitInputPixels: false });
const shrink = (picture: Sharp, size: number) =>
  picture.resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true });

/** Loads the pictures of the nodes and of everything visible in them, and frees them together. */
async function withPictures<T>(
  ck: any,
  folder: string,
  nodes: readonly PsdNode[],
  use: (image: (picture: { hash: string }) => any) => T,
): Promise<T> {
  const images = new Map<string, any>();
  const load = async (node: PsdNode): Promise<void> => {
    // `picturesOf` lists the same ones for whoever has to fetch them first.
    for (const picture of [node.picture, node.shape, node.mask?.picture]) {
      if (!picture || images.has(picture.hash)) continue;
      const png = sharp(join(folder, 'pictures', `${picture.hash}.png`))
        .ensureAlpha()
        .raw();
      const { data, info } = await png.toBuffer({ resolveWithObject: true });
      images.set(picture.hash, toImage(ck, { width: info.width, height: info.height, data }));
    }
    for (const child of node.children ?? []) if (child.visible) await load(child);
  };
  try {
    for (const node of nodes) await load(node);
    return use(({ hash }) => images.get(hash));
  } finally {
    for (const image of images.values()) image.delete();
  }
}

async function convert(task: WorkerTask & { type: 'convert' }): Promise<Converted> {
  const { source, folder, limits } = task;
  const file = await readFile(source);
  const psd = openPsd(new Uint8Array(file.buffer, file.byteOffset, file.byteLength), limits);
  const ck = await loadCanvasKit();
  const saved = new Set<string>();
  const manifest = await convertPsd(ck, psd, {
    store: async (pixels) => {
      const png = await raw(pixels).png().toBuffer();
      const hash = createHash('sha256').update(png).digest('hex');
      if (!saved.has(hash)) await writeFile(join(folder, 'pictures', `${hash}.png`), png);
      saved.add(hash);
      return { hash, bytes: png.length };
    },
  });
  await savePreviews(ck, psd, manifest, folder);
  await writeFile(join(folder, MANIFEST_FILE), JSON.stringify(manifest));
  const layers: WorkerLayer[] = [];
  for (const { node, parents } of walkNodes(manifest.children))
    layers.push({
      nodeId: node.id,
      parentId: parents.at(-1)?.id ?? null,
      name: node.name,
      kind: node.kind,
      pictureHash: node.picture?.hash ?? null,
    });
  const { width, height, layerCount, groupCount } = manifest;
  return { width, height, layerCount, groupCount, layers };
}

async function savePreviews(
  ck: any,
  psd: PsdSource,
  manifest: PsdManifest,
  folder: string,
): Promise<void> {
  const { width, height, children } = manifest;
  const stored = psd.readComposite();
  let picture: Pixels | undefined = stored;
  if (!stored) {
    manifest.preview = 'approximate';
    const area = { x: 0, y: 0, width, height };
    const shown = children.filter(({ visible }) => visible);
    picture = await withPictures(ck, folder, shown, (image) =>
      composeArea(ck, children, area, { image, isVisible: ({ visible }) => visible }),
    );
  }
  // Everything is hidden or empty.
  picture ??= { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  await shrink(raw(picture), PREVIEW_SIZE)
    .webp({ quality: 90, smartSubsample: true })
    .toFile(join(folder, 'preview.webp'));
  const small = !stored && psd.thumbnail?.length ? sharp(psd.thumbnail) : raw(picture);
  await shrink(small, THUMBNAIL_SIZE).webp({ quality: 85 }).toFile(join(folder, 'thumbnail.webp'));
}

async function composeGroup(task: WorkerTask & { type: 'group' }): Promise<ComposedGroup> {
  const { folder, nodeId, target } = task;
  const manifest = JSON.parse(await readFile(join(folder, MANIFEST_FILE), 'utf8')) as PsdManifest;
  const group = findNode(manifest.children, nodeId)?.node;
  if (!group) throw new Error(`There is no layer ${nodeId}`);
  const ck = await loadCanvasKit();
  const composed = await withPictures(ck, folder, [group], (image) =>
    composeNode(ck, group, { image, isVisible: ({ visible }) => visible }),
  );
  if (!composed) return { isEmpty: true };
  await mkdir(dirname(target), { recursive: true });
  const draft = `${target}.${process.pid}.tmp`;
  await raw(composed).png().toFile(draft);
  await rename(draft, target);
  return { isEmpty: false };
}

async function readFingerprint(path: string): Promise<Fingerprint> {
  const digest = (part: Uint8Array) => createHash('sha1').update(part).digest('base64');
  const file = await readFile(path);
  return fingerprint(new Uint8Array(file.buffer, file.byteOffset, file.byteLength), digest);
}

/** What is left of a version when its content is deleted, for `findOrigin`. */
async function storeFingerprint(
  task: WorkerTask & { type: 'fingerprint' },
): Promise<StoredFingerprint> {
  const { states, facts } = await readFingerprint(task.source);
  return { states, facts: Object.fromEntries(facts) };
}

/** Whether a file was made from the current version, and from none of the older ones. */
async function findOrigin(task: WorkerTask & { type: 'origin' }): Promise<FoundOrigin> {
  // One after the other, so that only one file is in memory at a time.
  const read = (name: string) => readFingerprint(join(task.folder, name));
  const saved = await read(task.saved);
  const current = await read(task.current);
  const isFromCurrent = (older: Fingerprint) => originOf(saved, current, older) === 'current';
  for (const { states, facts } of task.remembered)
    if (!isFromCurrent({ states, facts: new Map(Object.entries(facts)) }))
      return { isCurrent: false };
  for (const name of task.older) if (!isFromCurrent(await read(name))) return { isCurrent: false };
  return { isCurrent: true };
}

const start = (task: WorkerTask): Promise<unknown> => {
  if (task.type === 'convert') return convert(task);
  if (task.type === 'fingerprint') return storeFingerprint(task);
  return task.type === 'group' ? composeGroup(task) : findOrigin(task);
};

process.once('message', (task: WorkerTask) => {
  const work = start(task);
  work
    .then(
      (result): WorkerReply<unknown> => ({ result }),
      (error: unknown): WorkerReply<unknown> => ({
        error: error instanceof Error ? error.message : String(error),
        isExpected: error instanceof PsdError,
      }),
    )
    .then((reply) => process.send!(reply, () => process.exit(0)));
});
// Without its parent nobody would take the result.
process.once('disconnect', () => process.exit(1));
