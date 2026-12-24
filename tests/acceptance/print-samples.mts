import { EditorController, type ClipboardContent } from '../../packages/engine/editor/src/index.js';
import { sampleDocument, samplePhoto, SAMPLE_SIZE } from '../../apps/web/src/editor/export/fixtures.js';

/**
 * Prints the samples for exporting the way the app keeps copied layers, so that a test can paste
 * them. The packages are ES modules, which the test runner cannot load itself.
 */
const { store, sheet, frames } = sampleDocument();
let copied: ClipboardContent | undefined;
const controller = new EditorController(store as never, {
  clipboard: { read: () => copied, write: (content) => void (copied = content) },
});
controller.refresh();
controller.commands.copy([sheet]);
const cells = [...frames].map(([name, id]) => ({ name, ...controller.scene.getNode(id)!.bounds }));
const { width, height } = controller.scene.getNode(sheet)!.bounds;
process.stdout.write(
  JSON.stringify({
    copied,
    cells,
    size: { width, height },
    photo: { ...SAMPLE_SIZE, pixels: [...samplePhoto()] },
  }),
);
