import { loadCanvasKit } from '@design-studio/renderer-canvaskit';
import { safeFileName } from '@design-studio/psd-io';
import { shownFrame } from '@design-studio/psd-render';
import { addSetting } from '../../ui/export-settings/index.js';
import { showToast } from '../../ui/Toast.js';
import { counted, download, type PsdFile } from '../psd-library/library.js';
import { MIME_TYPES } from './encode.js';
import type { PictureLink } from './drag-out.js';
import { runExport } from './export-job.js';
import { baseName, planExport, targetsOf } from './export-plan.js';
import type { PsdViewer } from './viewer.js';
import { ZipWriter } from './zip.js';

const KEEP_URL_MS = 60_000;

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  download(url, name);
  setTimeout(() => URL.revokeObjectURL(url), KEEP_URL_MS);
}

export function saveBytes(bytes: Uint8Array, type: string, name: string): void {
  saveBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), name);
}

/** Whether there is anything to see of the layer or group on its own. */
export function hasPicture(viewer: PsdViewer, id: number): boolean {
  const node = viewer.node(id);
  if (!node) return false;
  return node.children ? shownFrame(node, viewer.isVisible) !== undefined : Boolean(node.picture);
}

/**
 * The trimmed PNG that the server has of a layer or group. There is none for a group that looks
 * different by now, because the server only knows it as it is in the file.
 */
export function linkOf(
  viewer: PsdViewer,
  { id: fileId, hash }: PsdFile,
  id: number,
): PictureLink | undefined {
  const node = viewer.node(id);
  if (!node || !hasPicture(viewer, id) || !viewer.arrangement.looksOriginal(node)) return undefined;
  return { name: safeFileName(node.name), url: `/api/psds/${fileId}/nodes/${id}?v=${hash}` };
}

/** Saves the same picture for a group as it is now, which is put together here. */
export async function saveAsArranged(viewer: PsdViewer, id: number): Promise<void> {
  const node = viewer.node(id)!;
  const [setting] = addSetting([]);
  const path = `${safeFileName(node.name)}.png`;
  try {
    const empty = await runExport(await loadCanvasKit(), {
      plan: [{ target: { kind: 'node', node, parents: [] }, files: [{ path, setting: setting! }] }],
      nodes: viewer.nodes,
      isVisible: viewer.isVisible,
      trims: true,
      readPicture: (picture) => viewer.pictures.read(picture),
      save: (name, bytes) => saveBytes(bytes, MIME_TYPES.png, name),
    });
    if (empty.length > 0) showToast('There is nothing to see in this layer.');
  } catch (error) {
    showToast(`The download failed. ${error instanceof Error ? error.message : ''}`.trim());
  }
}

/** Saves these layers as they are in the file, each in the folder of its groups. */
export async function savePictures(
  viewer: PsdViewer,
  { name, version }: Pick<PsdFile, 'name' | 'version'>,
  ids: readonly number[],
): Promise<void> {
  const nodes = viewer.manifest.children;
  const zip = new ZipWriter();
  let count = 0;
  try {
    await runExport(await loadCanvasKit(), {
      plan: planExport(targetsOf(nodes, new Set(ids)), addSetting([]), {
        ...{ fileName: name, keepsFolders: true },
      }),
      ...{ nodes, isVisible: (node) => node.visible, trims: true },
      readPicture: (picture) => viewer.pictures.read(picture),
      save: (path, bytes) => {
        zip.add(path, bytes);
        count += 1;
      },
    });
    if (count === 0) return showToast('There is nothing to see in these layers.');
    saveBlob(zip.finish(), `${baseName(name)} v${version} changes.zip`);
    showToast(`${counted(count, 'picture')} downloaded`);
  } catch (error) {
    showToast(`The download failed. ${error instanceof Error ? error.message : ''}`.trim());
  }
}
