import { showToast } from './Toast.js';

type Told = {
  /** What the notice says when it worked. */
  done: string;
  /** What it says when the browser did not allow it. */
  failed?: string;
};

/** What a notice says about the words of one or more layers. */
export const textsCopied = (count: number): string =>
  count === 1 ? 'Text copied' : `${count} texts copied`;

/** Copies a text and says so, or says that it did not work. */
export async function copyText(text: string, { done, failed }: Told): Promise<boolean> {
  const isCopied = await toClipboard(text);
  showToast(isCopied ? done : (failed ?? 'The text could not be copied'));
  return isCopied;
}

/** For names: people see which one it was, because menus do not always show it. */
export function copyName(name: string): void {
  void copyText(name, { done: 'Name copied', failed: 'The name could not be copied' });
}

/**
 * Copies a text that is still on its way. Browsers only allow copying shortly after a click or a
 * key, so if it takes too long, the notice offers a button for another click.
 */
export async function copyTextLater(
  text: Promise<string>,
  told: (text: string) => Told,
): Promise<void> {
  const isWritten = writeLater(text);
  // A text that cannot be read at all is told by the caller.
  const ready = await text;
  if (await isWritten) return showToast(told(ready).done);
  if (await toClipboard(ready)) return showToast(told(ready).done);
  showToast('The text is ready', { label: 'Copy', run: () => void copyText(ready, told(ready)) });
}

async function writeLater(text: Promise<string>): Promise<boolean> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  const blob = text.then((ready) => new Blob([ready], { type: 'text/plain' }));
  // The browser may give up before it looks at the text.
  blob.catch(() => undefined);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
    return true;
  } catch {
    return false;
  }
}

/** Says nothing, for places that show in another way whether it worked. */
export async function toClipboard(text: string): Promise<boolean> {
  try {
    // Missing on pages without a secure connection, like in a local network.
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // The older way may still be allowed.
  }
  return copyByCommand((data) => data.setData('text/plain', text), text);
}

/**
 * The way that works on every page, right after a click or a key. Some browsers only copy when
 * something is marked; for those there has to be a text to mark.
 */
export function copyByCommand(fill: (data: DataTransfer) => void, marked?: string): boolean {
  let isFilled = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    fill(event.clipboardData);
    isFilled = true;
  };
  const run = () => {
    document.addEventListener('copy', onCopy, true);
    try {
      return document.execCommand('copy') && isFilled;
    } catch {
      return false;
    } finally {
      document.removeEventListener('copy', onCopy, true);
    }
  };
  return run() || (marked !== undefined && withMarked(marked, run));
}

function withMarked(text: string, run: () => boolean): boolean {
  const before = document.activeElement as HTMLElement | null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  // Nothing outside of an open dialog can be marked.
  (before?.closest('dialog, [role=dialog]') ?? document.body).append(field);
  field.select();
  const isCopied = run();
  field.remove();
  before?.focus({ preventScroll: true });
  return isCopied;
}
