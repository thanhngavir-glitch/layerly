import { effectFileUrl } from './effects-api.js';

/** The browser keeps these files, because what is behind an address never changes. */
export async function loadFile(hash: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(effectFileUrl(hash), { signal });
  if (!response.ok) throw new Error('A file of the effect could not be loaded.');
  return response.blob();
}
