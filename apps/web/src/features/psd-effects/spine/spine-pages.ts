import { readImage } from '@design-studio/psd-render';

/**
 * Makes a picture of an atlas ready to draw. Spine can multiply the colors with the opacity before
 * it writes them. Then they must not be multiplied once more. The caller deletes it.
 */
export function openPage(ck: any, bytes: Uint8Array, isPremultiplied: boolean): any {
  const image = decode(ck, bytes);
  if (!isPremultiplied) return withMipmaps(image);
  const { width, height, data } = readImage(ck, image);
  image.delete();
  const info = {
    ...{ width, height, colorType: ck.ColorType.RGBA_8888 },
    ...{ alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB },
  };
  return withMipmaps(ck.MakeImage(info, data, width * 4));
}

/** Smaller copies, so that nothing flickers when it is drawn much smaller. */
function withMipmaps(image: any): any {
  const copy = image.makeCopyWithDefaultMipmaps();
  if (!copy) return image;
  image.delete();
  return copy;
}

function decode(ck: any, bytes: Uint8Array): any {
  const image = ck.MakeImageFromEncoded(bytes);
  if (!image) throw new Error('A picture of the atlas could not be read.');
  return image;
}

/**
 * Older versions of Spine do not write down whether they have multiplied the colors. Then no color
 * is ever brighter than its opacity, which soft edges show.
 */
export function looksPremultiplied(ck: any, bytes: Uint8Array): boolean {
  const image = decode(ck, bytes);
  const { data } = readImage(ck, image);
  image.delete();
  let hasSoftEdges = false;
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    if (Math.max(data[at]!, data[at + 1]!, data[at + 2]!) > alpha + 1) return false;
    hasSoftEdges ||= alpha > 0 && alpha < 250;
  }
  return hasSoftEdges;
}
