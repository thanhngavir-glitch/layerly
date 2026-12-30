import { copyByCommand } from '../ui/copy-text.js';
import { PICTURE_TYPES, placePictures } from './pictures.js';
import type { EditorSession } from './session.js';

/** Marks content that this app copied. The layers themselves are kept by the app. */
const MARK = '<meta name="design-studio-layers">';

/**
 * Replaces what another program copied earlier, so that pasting uses the layers. Other programs get
 * the words of the layers, if there are any. Says whether the browser allowed it.
 */
export function claimSystemClipboard(words: readonly string[]): boolean {
  const fill = (data: DataTransfer) => {
    // Word processors prefer this one over the plain words.
    data.setData('text/html', MARK + words.map(asHtml).join(''));
    if (words.length > 0) data.setData('text/plain', words.join('\n'));
  };
  // Safari only copies while something is marked, whatever it is.
  return copyByCommand(fill, words.join('\n') || ' ');
}

const ESCAPED: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const asHtml = (words: string) =>
  words
    .split('\n')
    .map((line) => `<div>${line.replace(/[&<>]/g, (sign) => ESCAPED[sign]!) || '<br>'}</div>`)
    .join('');

/** Pastes pictures from other programs, or else the layers that were copied in the app. */
export function pasteInto(session: EditorSession, clipboard: DataTransfer | null): void {
  const { controller } = session;
  const isOurs = clipboard?.getData('text/html').includes('design-studio-layers');
  const pictures = [...(clipboard?.files ?? [])].filter(({ type }) => PICTURE_TYPES.includes(type));
  if (!isOurs && pictures.length > 0) void placePictures(session, pictures);
  else controller.commands.paste({ view: controller.visibleArea() });
}
