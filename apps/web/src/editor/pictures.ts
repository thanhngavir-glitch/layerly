import { Signal } from '@design-studio/editor-engine';
import type { Point } from '@design-studio/geometry';
import type { LoadedPicture } from '@design-studio/renderer-canvaskit';
import { errorMessage } from '../app/api.js';
import { blobUrl, uploadBlob } from '../app/blobs.js';
import { useAppStore } from '../app/store.js';
import type { EditorSession } from './session.js';

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export type Picture = { name: string; hash: string; width: number; height: number };
/** A picture on its way to the server, or one that did not arrive. */
export type PictureUpload = {
  id: number;
  name: string;
  /** From 0 to 1. */
  progress: number;
  failure?: string;
  /** Stops the upload, or removes the message about its failure. */
  dismiss(): void;
  retry?(): void;
};

export const pictureUploads = new Signal<readonly PictureUpload[]>([]);
let count = 0;

/** Reads a stored picture for drawing. */
export async function loadPicture(hash: string): Promise<LoadedPicture> {
  const response = await fetch(blobUrl(hash));
  if (!response.ok) throw new Error(`The picture is not available (${response.status})`);
  const picture = await createImageBitmap(await response.blob());
  const { width, height } = picture;
  return { source: shrink(picture), width, height };
}

const MAX_PIXELS = 24_000_000;
const MAX_SIDE = 8192;

/** Very large pictures would not fit into the memory of the graphics card. */
function shrink(picture: ImageBitmap): ImageBitmap | HTMLCanvasElement {
  const { width, height } = picture;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
  if (scale === 1) return picture;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d')!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas;
}

/** Uploads a picture while showing how far it is. Resolves without one when it failed for good. */
export function uploadPicture(file: File): Promise<Picture | undefined> {
  const id = (count += 1);
  const name = file.name.replace(/\.[^.]+$/, '') || 'Image';
  const show = (change: Partial<PictureUpload>) =>
    pictureUploads.publish(
      pictureUploads.value.map((upload) => (upload.id === id ? { ...upload, ...change } : upload)),
    );
  const hide = () =>
    pictureUploads.publish(pictureUploads.value.filter((upload) => upload.id !== id));

  return new Promise((resolve) => {
    const start = async (): Promise<void> => {
      const abort = new AbortController();
      const cancel = () => {
        abort.abort();
        hide();
        resolve(undefined);
      };
      show({ progress: 0, failure: undefined, dismiss: cancel, retry: undefined });
      try {
        const size = await check(file);
        const { hash } = await uploadBlob(file, {
          signal: abort.signal,
          onProgress: (progress) => show({ progress }),
        });
        if (abort.signal.aborted) return;
        hide();
        resolve({ name, hash, ...size });
      } catch (error) {
        if (abort.signal.aborted) return;
        const isRefused = error instanceof PictureError;
        show({
          failure: isRefused ? error.message : errorMessage(error),
          retry: isRefused ? undefined : () => void start(),
        });
      }
    };
    pictureUploads.publish([
      ...pictureUploads.value,
      { id, name: file.name || 'Image', progress: 0, dismiss: hide },
    ]);
    void start();
  });
}

class PictureError extends Error {}

async function check(file: File): Promise<{ width: number; height: number }> {
  const limit = useAppStore.getState().config.maxImageBytes;
  if (limit && file.size > limit)
    throw new PictureError(`Pictures can be up to ${Math.floor(limit / 1024 / 1024)} MB.`);
  const known = !file.type || PICTURE_TYPES.includes(file.type);
  const picture = known ? await createImageBitmap(file).catch(() => undefined) : undefined;
  if (!picture) throw new PictureError('Only PNG, JPG, WebP and GIF pictures can be placed.');
  const { width, height } = picture;
  picture.close();
  return { width, height };
}

/** Puts pictures on the page around a point of the world, or in the middle of the view. */
export async function placePictures(
  { controller }: EditorSession,
  files: readonly File[],
  at?: Point,
): Promise<void> {
  if (files.length === 0) return;
  const pageId = controller.pageId;
  const area = controller.visibleArea();
  const center = at ?? { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  const pictures = (await Promise.all(files.map(uploadPicture))).filter((picture) => !!picture);
  // The file may have been closed, or the user may work on another page by now.
  if (pictures.length === 0 || controller.pageId !== pageId) return;
  controller.commands.placePictures(pictures, center);
}

/** Lets the user choose pictures from the computer. */
export function choosePictures(multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = PICTURE_TYPES.join();
    input.multiple = multiple;
    input.hidden = true;
    input.addEventListener('change', () => finish([...(input.files ?? [])]));
    input.addEventListener('cancel', () => finish([]));
    // Safari only opens the dialog for an input that is part of the page.
    document.body.append(input);
    const finish = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.click();
  });
}
