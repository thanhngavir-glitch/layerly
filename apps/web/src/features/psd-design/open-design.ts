import { toDesignNodes, type PsdManifest, type PsdNode } from '@design-studio/psd-io';
import { api, send, type FileRecord } from '../../app/api.js';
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

/** Makes a design file with everything that is in a Photoshop file, and returns its address. */
export async function openAsDesign(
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
  return `/editor/${id}`;
}

/** The same for a file that is not open here. */
export async function openFileAsDesign(file: PsdFile): Promise<string> {
  const { width, height, children } = await loadManifest(file);
  return openAsDesign(
    file,
    { width, height },
    { nodes: children, isVisible: ({ visible }) => visible, readPicture: pictureReader(file.id) },
  );
}
