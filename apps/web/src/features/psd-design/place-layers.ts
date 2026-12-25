import type { NodeTree } from '@design-studio/document';
import type { Point } from '@design-studio/geometry';
import { toDesignNodes, type PsdManifest } from '@design-studio/psd-io';
import { errorMessage } from '../../app/api.js';
import type { EditorSession } from '../../editor/session.js';
import { showToast } from '../../ui/Toast.js';
import type { PsdFile } from '../psd-library/library.js';
import { toFrame, toTrees } from './design-tree.js';
import { report, whileImporting } from './import-status.js';
import { designName, loadManifest, pictureReader } from './open-design.js';
import { storePictures } from './store-pictures.js';

/** Something of the library: some layers and groups of a file, or all of it without `ids`. */
export type LibraryItem = { file: PsdFile; manifest?: PsdManifest; ids?: ReadonlySet<number> };

/** Marks a drag from the library. What is dragged is kept here, as a drag only carries text. */
export const LIBRARY_TYPE = 'application/x-design-studio-library';
let dragged: LibraryItem | undefined;

export function startLibraryDrag(data: DataTransfer, item: LibraryItem): void {
  dragged = item;
  data.effectAllowed = 'copy';
  data.setData(LIBRARY_TYPE, item.file.id);
}

/** What was dropped, when it came from the library. */
export function droppedFromLibrary(data: DataTransfer): LibraryItem | undefined {
  return data.types.includes(LIBRARY_TYPE) ? dragged : undefined;
}

/** What somebody picked can be seen and moved, whatever it was like in the file. */
const free = (tree: NodeTree): NodeTree => ({
  ...tree,
  properties: { ...tree.properties, locked: false },
});

async function toLayers({ file, manifest, ids }: LibraryItem) {
  const { width, height, children } = manifest ?? (await loadManifest(file));
  const design = toDesignNodes(
    children,
    ids && { ids, isVisible: ({ id, visible }) => visible || ids.has(id) },
  );
  const source = { psdId: file.id, readPicture: pictureReader(file.id) };
  const trees = toTrees(design.nodes, await storePictures(design.nodes, source));
  const name = designName(file.name);
  return {
    trees: ids ? trees.map(free) : [toFrame(name, { width, height }, trees)],
    notes: design.notes,
  };
}

/** Puts layers of the library around a point of the page, or in the middle of the view. */
export async function placeLayers(
  session: EditorSession,
  item: LibraryItem,
  at?: Point,
): Promise<void> {
  const { controller, fileId } = session;
  const { pageId } = controller;
  const area = controller.visibleArea();
  const center = at ?? { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  try {
    const { trees, notes } = await whileImporting(() => toLayers(item));
    // The file may have been closed, or the user may work on another page by now.
    if (!session.canvas?.isConnected || controller.pageId !== pageId) return;
    if (trees.length === 0) return showToast('There is nothing to see in these layers.');
    controller.commands.placeTrees(trees, center);
    report(fileId, item.file.name, notes);
  } catch (error) {
    showToast(errorMessage(error));
  }
}
