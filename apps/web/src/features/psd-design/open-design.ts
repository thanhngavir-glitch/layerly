import { toDesignNodes, type PsdManifest, type PsdNode } from '@design-studio/psd-io';
import { api, send, type FileRecord } from '../../app/api.js';
import { filePath } from '../../app/links.js';
import { fileUrl, type PsdFile } from '../psd-library/library.js';
import { toFrame, toTrees } from './design-tree.js';
import { report } from './import-status.js';
import { storePictures, type PictureSource } from './store-pictures.js';

export const designName = (fileName: string) => fileName.replace(/\.(psd|psb)$/i, '') || fileName;

export type Arranged = {
  nodes: readonly PsdNode[];
  isVisible: (node: PsdNode) => boolean;
  readPicture: PictureSource['readPicture'];
};

/** Reads a picture of a file that is not open here. */
export const pictureReader =
  (psdId: string): PictureSource['readPicture'] =>
  async ({ hash }) => {
    const response = await fetch(`/api/psds/${psdId}/pictures/${hash}?v=${hash}`);
    if (!response.ok) throw new Error('A layer could not be loaded.');
    return new Uint8Array(await response.arrayBuffer());
  };

export const loadManifest = (file: Pick<PsdFile, 'id' | 'hash'>) =>
  api<PsdManifest>(fileUrl(file, 'manifest'));

/** Opens the design file that belongs to a PSD for the whole team, and returns its address. */
export async function openDesign(file: PsdFile, layers?: readonly PsdNode[]): Promise<string> {
  const path = `/api/psds/${file.id}/design`;
  const { fileId, isNew } = await send<{ fileId: string; isNew: boolean }>('POST', path);
  if (isNew) {
    const { notes } = toDesignNodes(layers ?? (await loadManifest(file)).children);
    report(fileId, file.name, notes);
  }
  return filePath(fileId);
}

/** Makes a design file of its own, which has nothing to do with the PSD, and returns its address. */
export async function copyToDesign(
  file: PsdFile,
  size: { width: number; height: number },
  { nodes, isVisible, readPicture }: Arranged,
): Promise<string> {
  const design = toDesignNodes(nodes, { isVisible });
  const pictureOf = await storePictures(design.nodes, { psdId: file.id, readPicture });
  const name = designName(file.name);
  const content = [toFrame(name, size, toTrees(design.nodes, pictureOf))];
  const { id } = await send<FileRecord>('POST', '/api/files', { name, content });
  report(id, file.name, design.notes);
  return filePath(id);
}

/** The same for a file that is not open here. */
export async function copyFileToDesign(file: PsdFile): Promise<string> {
  const { width, height, children } = await loadManifest(file);
  return copyToDesign(
    file,
    { width, height },
    { nodes: children, isVisible: ({ visible }) => visible, readPicture: pictureReader(file.id) },
  );
}
