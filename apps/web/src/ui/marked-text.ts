/** Text on the page that a person marks to copy it, in places where the rest cannot be marked. */
const MARKABLE = '.can-mark, .ps__hint, input, textarea, [contenteditable=true]';

/** Whether a person marked text on the page. Then copying is about that text, not about layers. */
export function hasMarkedText(): boolean {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  // Firefox can give no text for the selection itself while the rest of the page cannot be marked.
  return selection.getRangeAt(0).toString().trim() !== '';
}

export function unmarkText(): void {
  if (hasMarkedText()) document.getSelection()!.removeAllRanges();
}

/** Lets go of marked text once somebody presses elsewhere, like on the canvas or a layer. */
export function unmarkOnPress(): () => void {
  const onPress = ({ button, target }: PointerEvent) => {
    if (button !== 0 || (target instanceof Element && target.closest(MARKABLE))) return;
    unmarkText();
  };
  window.addEventListener('pointerdown', onPress, true);
  return () => window.removeEventListener('pointerdown', onPress, true);
}
