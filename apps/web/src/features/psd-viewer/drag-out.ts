/** Marks a drag from the list of layers. What is dragged is kept by the list itself. */
export const LAYERS_TYPE = 'application/x-psd-layers';

export type PictureLink = {
  /** Without the ending. */
  name: string;
  /** On this server. */
  url: string;
};

/**
 * Whether something dragged out of the window becomes a file. Only browsers built on Chromium do
 * that. They do not tell, so it has to be taken from their name.
 */
export function canDragOut(userAgent: string = navigator.userAgent): boolean {
  return /\bChrome\/\d/.test(userAgent) && !/\b(Android|Mobile)\b/.test(userAgent);
}

/**
 * Lets a drag end outside of the window, where the browser loads the picture and saves it under
 * this name. It is asked for like any other address of the server, as the person signed in.
 */
export function setDownload(data: DataTransfer, { name, url }: PictureLink): void {
  const address = new URL(url, window.location.origin).href;
  data.setData('DownloadURL', `image/png:${name}.png:${address}`);
}
