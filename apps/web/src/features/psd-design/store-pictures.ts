import type { DesignNode, PsdNode, PsdPicture } from '@design-studio/psd-io';
import { composeArea } from '@design-studio/psd-render';
import { loadCanvasKit } from '@design-studio/renderer-canvaskit';
import { send } from '../../app/api.js';
import { uploadBlob } from '../../app/blobs.js';
import { addSetting } from '../../ui/export-settings/index.js';
import { encodePicture } from '../psd-viewer/encode.js';
import { withImages } from '../psd-viewer/export-job.js';
import type { StoredPicture } from './design-tree.js';

export type PictureSource = {
  /** The file in the library that the pictures belong to. */
  psdId: string;
  readPicture: (picture: Pick<PsdPicture, 'hash'>) => Promise<Uint8Array>;
};

const isShown = ({ visible }: PsdNode) => visible;
const isMerged = ({ picture }: DesignNode) => picture?.kind === 'merged';

function leavesOf(nodes: readonly DesignNode[]): DesignNode[] {
  return nodes.flatMap((node) => (node.children ? leavesOf(node.children) : [node]));
}

const upload = (bytes: Uint8Array) =>
  uploadBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));

/**
 * Makes sure that design files can use the pictures of these nodes for good. The server has those
 * of single layers. Those of several layers are put together here first.
 */
export async function storePictures(
  nodes: readonly DesignNode[],
  { psdId, readPicture }: PictureSource,
): Promise<(node: DesignNode) => StoredPicture | undefined> {
  const leaves = leavesOf(nodes);
  const stored = new Map<DesignNode, StoredPicture>();
  for (const node of leaves)
    if (node.picture?.kind === 'stored') stored.set(node, { ...node, hash: node.picture.hash });
  const hashes = [...new Set([...stored.values()].map(({ hash }) => hash))];
  if (hashes.length > 0) {
    const { missing } = await send<{ missing: string[] }>(
      'POST',
      `/api/psds/${psdId}/pictures/keep`,
      { hashes },
    );
    // Somebody replaced the file, but its pictures are still here.
    for (const hash of missing) await upload(await readPicture({ hash }));
  }

  const merged = leaves.filter(isMerged);
  if (merged.length === 0) return (node) => stored.get(node);
  const ck = await loadCanvasKit();
  const [setting] = addSetting([]);
  for (const node of merged) {
    if (node.picture?.kind !== 'merged') continue;
    const parts = node.picture.nodes;
    const drawn = await withImages(ck, parts, { isVisible: isShown, readPicture }, (options) =>
      composeArea(ck, parts, node, options, { trim: true }),
    );
    if (!drawn) continue;
    const { hash } = await upload(await encodePicture(ck, drawn, setting!));
    const { x, y, width, height } = drawn;
    stored.set(node, { x, y, width, height, hash });
  }
  return (node) => stored.get(node);
}
