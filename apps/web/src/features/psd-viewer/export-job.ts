import type { PsdNode, PsdPicture } from '@design-studio/psd-io';
import {
  composeArea,
  composeNode,
  type Composed,
  type ComposeOptions,
} from '@design-studio/psd-render';
import { encodePicture, type LossyEncoder } from './encode.js';
import type { ExportTarget, PlannedTarget } from './export-plan.js';

export type ExportJob = {
  plan: readonly PlannedTarget[];
  /** All layers of the document, for areas. */
  nodes: readonly PsdNode[];
  isVisible: (node: PsdNode) => boolean;
  /** Cuts off everything around a layer that is fully transparent. Areas keep their size. */
  trims: boolean;
  readPicture: (picture: PsdPicture) => Promise<Uint8Array>;
  save: (path: string, bytes: Uint8Array) => void;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  /** Writes JPG and WebP. The browser does it when nothing else is given. */
  encodeLossy?: LossyEncoder;
};

/** Draws and writes everything in the plan. Returns the targets that have nothing to see. */
export async function runExport(ck: any, job: ExportJob): Promise<ExportTarget[]> {
  const { plan, signal, save, onProgress } = job;
  const total = plan.reduce((sum, { files }) => sum + files.length, 0);
  const empty: ExportTarget[] = [];
  let done = 0;
  for (const { target, files } of plan) {
    signal?.throwIfAborted();
    // The picture of a layer is what is wanted already, byte for byte.
    const stored =
      target.kind === 'node' && !target.node.children && job.trims
        ? target.node.picture
        : undefined;
    let drawn: Composed | undefined;
    let isEmpty = false;
    for (const { path, setting } of files) {
      if (!isEmpty) {
        if (stored && setting.format === 'png' && setting.scale === 1) {
          save(path, await job.readPicture(stored));
        } else {
          drawn ??= await draw(ck, target, job);
          if (drawn) save(path, await encodePicture(ck, drawn, setting, job.encodeLossy));
          else isEmpty = true;
        }
      }
      done += 1;
      onProgress?.(done, total);
      // Lets the page draw and react in between.
      await new Promise((resolve) => setTimeout(resolve));
      signal?.throwIfAborted();
    }
    if (isEmpty) empty.push(target);
  }
  return empty;
}

/** Puts a target together at the size of the document, with exact pixels. */
async function draw(
  ck: any,
  target: ExportTarget,
  { nodes, isVisible, trims, readPicture }: ExportJob,
): Promise<Composed | undefined> {
  const drawn = target.kind === 'node' ? [target.node] : nodes.filter(isVisible);
  return withImages(ck, drawn, { isVisible, readPicture }, (options) =>
    target.kind === 'node'
      ? composeNode(ck, target.node, options, { trim: trims })
      : composeArea(ck, nodes, target.area, options),
  );
}

/** Loads everything that is needed to draw these nodes, for as long as `work` runs. */
export async function withImages<T>(
  ck: any,
  nodes: readonly PsdNode[],
  { isVisible, readPicture }: Pick<ExportJob, 'isVisible' | 'readPicture'>,
  work: (options: ComposeOptions) => T,
): Promise<T> {
  const needed = new Map<string, PsdPicture>();
  const collect = (node: PsdNode) => {
    for (const picture of [node.picture, node.shape, node.mask?.picture])
      if (picture) needed.set(picture.hash, picture);
    for (const child of node.children ?? []) if (isVisible(child)) collect(child);
  };
  nodes.forEach(collect);

  const images = new Map<string, any>();
  try {
    await Promise.all(
      [...needed.values()].map(async (picture) => {
        const image = ck.MakeImageFromEncoded(await readPicture(picture));
        if (!image) throw new Error('A layer could not be read.');
        images.set(picture.hash, image);
      }),
    );
    return work({ image: ({ hash }: PsdPicture) => images.get(hash), isVisible });
  } finally {
    for (const image of images.values()) image.delete();
  }
}
