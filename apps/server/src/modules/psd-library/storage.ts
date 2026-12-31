import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  findNode,
  HEADER_BYTES,
  MANIFEST_VERSION,
  readHeader,
  TEXTS_VERSION,
  toDesignNodes,
  type DesignNode,
  type PsdManifest,
  type PsdNode,
} from '@design-studio/psd-io';
import { collect, eachOf, readAll, type Checkout, type ObjectStorage } from '../../storage/index.js';
import { blobKey } from '../blobs/index.js';

/** With its version, so that one from before an upgrade counts as missing. */
export const MANIFEST_FILE = `manifest-${MANIFEST_VERSION}.json`;
export const TEXTS_FILE = `texts-${TEXTS_VERSION}.json`;
const DERIVED = 'derived/psd';
const AT_ONCE = 16;

/** The files of the pictures that are needed to draw these nodes. */
export function picturesOf(nodes: readonly PsdNode[]): string[] {
  return nodes.flatMap(({ picture, shape, mask, children = [] }) => [
    ...[picture, shape, mask?.picture].flatMap((each) => (each ? [pictureFile(each.hash)] : [])),
    ...picturesOf(children.filter(({ visible }) => visible)),
  ]);
}
const pictureFile = (picture: string) => `pictures/${picture}.png`;

export type CanvasSize = { width: number; height: number };

/** Files for a program that reads them, and a place for what it makes. */
export type Workplace = { path: string; draft: string; release(): Promise<void> };

/**
 * Where the files of the library are. Originals belong to the blob store and are backed up.
 * Everything in `derived` can be made from them again.
 */
export class PsdStorage {
  /** Files in progress are always on this computer. */
  private readonly drafts: string;
  /** Of originals somebody asked for. The same content always has the same size. */
  private readonly sizes = new Map<string, CanvasSize>();

  constructor(
    readonly objects: ObjectStorage,
    dataDir: string,
  ) {
    this.drafts = join(dataDir, DERIVED);
  }

  original(hash: string): string {
    return blobKey(hash);
  }

  /** The folder with everything that was made from one original. */
  folder(hash: string): string {
    return `${DERIVED}/${hash}`;
  }

  manifest(hash: string): string {
    return `${this.folder(hash)}/${MANIFEST_FILE}`;
  }

  /** What the text layers say. Made when somebody asks for it. */
  texts(hash: string): string {
    return `${this.folder(hash)}/${TEXTS_FILE}`;
  }

  preview(hash: string, size: 'preview' | 'thumbnail'): string {
    return `${this.folder(hash)}/${size}.webp`;
  }

  picture(hash: string, picture: string): string {
    return `${this.folder(hash)}/${pictureFile(picture)}`;
  }

  group(hash: string, nodeId: number): string {
    return `${this.folder(hash)}/groups/${nodeId}.png`;
  }

  /** The manifest is stored last, so with it everything else is there. */
  async hasPictures(hash: string): Promise<boolean> {
    return (await this.objects.head(this.manifest(hash), true)) !== undefined;
  }

  /** The size of the canvas, from the start of the original. Nothing else is read. */
  async canvasSize(hash: string): Promise<CanvasSize | undefined> {
    const known = this.sizes.get(hash);
    if (known) return known;
    const start = { start: 0, end: HEADER_BYTES - 1 };
    const original = await this.objects.read(this.original(hash), start);
    if (!original) return undefined;
    const { width, height } = readHeader(await collect(original.stream));
    this.sizes.set(hash, { width, height });
    return { width, height };
  }

  /** The original as a file, and a folder to put the results in. */
  async openOriginal(hash: string): Promise<Workplace | undefined> {
    const files = await this.objects.checkout('blobs', [hash]);
    if (!files) return undefined;
    const draft = join(this.drafts, `${hash}.${crypto.randomUUID()}.tmp`);
    await mkdir(join(draft, 'pictures'), { recursive: true });
    return this.workplace({ ...files, path: join(files.path, hash) }, draft);
  }

  /** Several originals in one folder, each under its hash. Returns nothing when one is missing. */
  async openOriginals(hashes: readonly string[]): Promise<Checkout | undefined> {
    return this.objects.checkout('blobs', [...new Set(hashes)]);
  }

  private async layersOf(hash: string): Promise<readonly PsdNode[] | undefined> {
    const manifest = await readAll(this.objects, this.manifest(hash));
    return manifest && (JSON.parse(manifest.toString()) as PsdManifest).children;
  }

  /** The manifest, with the pictures that are put together for a design file. */
  async openForDesign(hash: string): Promise<Checkout | undefined> {
    const layers = await this.layersOf(hash);
    if (!layers) return undefined;
    const joined = ({ picture, children = [] }: DesignNode): PsdNode[] => [
      ...(picture?.kind === 'merged' ? picture.nodes : []),
      ...children.flatMap(joined),
    ];
    const pictures = picturesOf(toDesignNodes(layers).nodes.flatMap(joined));
    const names = [...new Set([MANIFEST_FILE, ...pictures])];
    return this.objects.checkout(this.folder(hash), names);
  }

  /** What is needed to put a group together. */
  async openGroup(hash: string, nodeId: number): Promise<Workplace | undefined> {
    const group = findNode((await this.layersOf(hash)) ?? [], nodeId)?.node;
    const names = group && [MANIFEST_FILE, ...picturesOf([group])];
    const files = names && (await this.objects.checkout(this.folder(hash), names));
    if (!files) return undefined;
    return this.workplace(files, join(this.drafts, `${hash}.${crypto.randomUUID()}.tmp`));
  }

  /**
   * Stores everything that was made. The same content may have been added before, and somebody may
   * be looking at it right now. Then the files are renewed one by one, and nothing is missing at
   * any time.
   */
  async finishDraft(draft: string, hash: string): Promise<void> {
    const folder = this.folder(hash);
    if (!(await this.objects.head(this.manifest(hash)))) await this.objects.removeFolder(folder);
    const entries = await readdir(draft, { recursive: true, withFileTypes: true });
    const names = entries
      .filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => relative(draft, join(parentPath, name)));
    const adopt = (name: string) =>
      this.objects.adopt(`${folder}/${name.split(sep).join('/')}`, join(draft, name));
    const pictures = names.filter((name) => name !== MANIFEST_FILE);
    await eachOf(pictures, AT_ONCE, adopt);
    await adopt(MANIFEST_FILE);
  }

  /** Drafts of a server that was stopped in the middle of them. */
  async removeOldDrafts(): Promise<void> {
    for (const name of await readdir(this.drafts).catch(() => []))
      if (name.endsWith('.tmp')) await rm(join(this.drafts, name), { recursive: true, force: true });
  }

  async removeAllDerived(): Promise<void> {
    await this.objects.removeFolder(DERIVED);
  }

  /** For files nobody has any more. */
  async removeEverything(hash: string): Promise<void> {
    await this.objects.removeFolder(this.folder(hash));
    await this.objects.remove(this.original(hash));
    this.sizes.delete(hash);
  }

  private workplace(files: { path: string; release(): Promise<void> }, draft: string): Workplace {
    const release = async () => {
      await rm(draft, { recursive: true, force: true });
      await files.release();
    };
    return { path: files.path, draft, release };
  }
}
