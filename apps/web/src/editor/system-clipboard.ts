import { PICTURE_TYPES, placePictures } from './pictures.js';
import type { EditorSession } from './session.js';

/** Marks content that this app copied. The layers themselves are kept by the app. */
const MARK = '<meta name="design-studio-layers">';

/** Replaces what another program copied earlier, so that pasting uses the layers. */
export function claimSystemClipboard(): void {
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData?.setData('text/html', MARK);
  };
  document.addEventListener('copy', onCopy, true);
  document.execCommand('copy');
  document.removeEventListener('copy', onCopy, true);
}

/** Pastes pictures from other programs, or else the layers that were copied in the app. */
export function pasteInto(session: EditorSession, clipboard: DataTransfer | null): void {
  const { controller } = session;
  const isOurs = clipboard?.getData('text/html').includes('design-studio-layers');
  const pictures = [...(clipboard?.files ?? [])].filter(({ type }) => PICTURE_TYPES.includes(type));
  if (!isOurs && pictures.length > 0) void placePictures(session, pictures);
  else controller.commands.paste({ view: controller.visibleArea() });
}
