import type { CanvasKitRenderer } from '@design-studio/renderer-canvaskit';

const SIZE = { width: 480, height: 270 };

/** Keeps a small picture of the first page for the file list. Losing one does no harm. */
export async function saveThumbnail(fileId: string, renderer: CanvasKitRenderer): Promise<void> {
  const image = await renderer.snapshot({ ...SIZE, format: 'png' });
  if (image.byteLength === 0) return;
  await fetch(`/api/files/${fileId}/thumbnail`, {
    method: 'PUT',
    headers: { 'content-type': 'image/png' },
    body: image as Uint8Array<ArrayBuffer>,
    // Lets the picture arrive when the page is being closed. Browsers allow 64 KB for that.
    keepalive: image.byteLength < 60_000,
  }).catch(() => undefined);
}
