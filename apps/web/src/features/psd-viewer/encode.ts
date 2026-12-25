import type { Pixels } from '@design-studio/psd-io';
import { readImage, toImage, withPaint } from '@design-studio/psd-render';
import type { ExportFormat, ExportSetting } from '../../ui/export-settings/index.js';
import { parseHex } from '../../ui/color.js';

type LossyFormat = Exclude<ExportFormat, 'png'>;
export type LossyEncoder = (
  pixels: Pixels,
  format: LossyFormat,
  quality: number,
) => Promise<Uint8Array>;

export const MIME_TYPES: Record<ExportFormat, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

/** Catmull-Rom, which keeps edges crisp when it enlarges. */
const CUBIC = [0, 0.5] as const;

/**
 * Writes a picture in the size and format of a setting. CanvasKit comes without JPG and WebP, so
 * the browser writes those.
 */
export async function encodePicture(
  ck: any,
  pixels: Pixels,
  setting: ExportSetting,
  encodeLossy: LossyEncoder = encodeInBrowser,
): Promise<Uint8Array> {
  const { scale, format, quality } = setting;
  // Going through a canvas would round the colors of transparent pixels.
  const isAsStored = scale === 1 && format !== 'jpg';
  const result = isAsStored ? toImage(ck, pixels) : enlarge(ck, pixels, setting);
  try {
    if (format !== 'png') return await encodeLossy(readImage(ck, result), format, quality);
    const bytes = result.encodeToBytes(ck.ImageFormat.PNG, 100) as Uint8Array | null;
    if (!bytes) throw new Error('The picture could not be written.');
    return bytes;
  } finally {
    result.delete();
  }
}

/** The caller deletes the image. */
function enlarge(ck: any, pixels: Pixels, { scale, format, background }: ExportSetting): any {
  const [width, height] = [pixels.width * scale, pixels.height * scale];
  const surface = ck.MakeSurface(width, height);
  if (!surface) throw new Error(`A picture of ${width} × ${height} pixels is too large.`);
  const image = toImage(ck, pixels);
  try {
    const canvas = surface.getCanvas();
    const color = format === 'jpg' ? (parseHex(background) ?? { r: 1, g: 1, b: 1 }) : undefined;
    canvas.clear(color ? ck.Color4f(color.r, color.g, color.b, 1) : ck.TRANSPARENT);
    withPaint(ck, {}, (paint) => {
      if (scale === 1) canvas.drawImage(image, 0, 0, paint);
      else
        canvas.drawImageRectCubic(
          image,
          ck.LTRBRect(0, 0, pixels.width, pixels.height),
          ck.LTRBRect(0, 0, width, height),
          ...CUBIC,
          paint,
        );
    });
    surface.flush();
    return surface.makeImageSnapshot();
  } finally {
    image.delete();
    surface.delete();
  }
}

async function encodeInBrowser(
  { width, height, data }: Pixels,
  format: LossyFormat,
  quality: number,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(`A picture of ${width} × ${height} pixels is too large.`);
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const type = MIME_TYPES[format];
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, quality / 100),
  );
  // Gives the memory back at once.
  canvas.width = canvas.height = 0;
  // Browsers write PNG, without saying so, when they do not know a type.
  if (blob?.type !== type) throw new Error('This browser cannot write the picture.');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Tries it out, because browsers cannot be asked. */
export async function writableFormats(encode = encodeInBrowser): Promise<ExportFormat[]> {
  const pixel = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) };
  const canWriteWebp = await encode(pixel, 'webp', 90).then(
    () => true,
    () => false,
  );
  return canWriteWebp ? ['png', 'jpg', 'webp'] : ['png', 'jpg'];
}
