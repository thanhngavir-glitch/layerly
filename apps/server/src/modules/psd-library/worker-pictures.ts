import { join } from 'node:path';
import type { Pixels, PsdNode } from '@design-studio/psd-io';
import { toImage } from '@design-studio/psd-render';
import sharp, { type Sharp } from 'sharp';

// Several threads would only take processor time away from the people who are editing.
sharp.concurrency(1);
sharp.cache(false);

export const raw = ({ width, height, data }: Pixels) =>
  sharp(data, { raw: { width, height, channels: 4 }, limitInputPixels: false });
export const shrink = (picture: Sharp, size: number) =>
  picture.resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true });

/** Loads the pictures of the nodes and of everything visible in them, and frees them together. */
export async function withPictures<T>(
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
