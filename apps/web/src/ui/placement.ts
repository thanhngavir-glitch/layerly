export type Placement =
  | 'bottom-start'
  | 'bottom-end'
  | 'bottom-center'
  | 'top-center'
  | 'right-start'
  | 'left-start';
export type Anchor = { left: number; right: number; top: number; bottom: number };

const GAP = 4;
const MARGIN = 8;

export function pointAnchor(x: number, y: number): Anchor {
  return { left: x, right: x, top: y, bottom: y };
}

/** Puts a floating element next to its anchor, on the other side when there is no room. */
export function place(element: HTMLElement, anchor: Anchor, placement: Placement, gap = GAP): void {
  const { offsetWidth: width, offsetHeight: height } = element;
  const center = (anchor.left + anchor.right) / 2;
  let x = anchor.left;
  let y = anchor.bottom + gap;
  if (placement === 'right-start') {
    x = anchor.right + gap;
    y = anchor.top - GAP;
    if (x + width > innerWidth - MARGIN) x = anchor.left - width - gap;
  } else if (placement === 'left-start') {
    x = anchor.left - width - gap;
    y = anchor.top;
    if (x < MARGIN) x = anchor.right + gap;
  } else {
    if (placement === 'bottom-end') x = anchor.right - width;
    if (placement.endsWith('center')) x = center - width / 2;
    const above = anchor.top - height - gap;
    if (placement === 'top-center' ? above >= MARGIN : y + height > innerHeight - MARGIN) y = above;
  }
  element.style.left = `${Math.round(Math.max(MARGIN, Math.min(x, innerWidth - width - MARGIN)))}px`;
  element.style.top = `${Math.round(Math.max(MARGIN, Math.min(y, innerHeight - height - MARGIN)))}px`;
}
