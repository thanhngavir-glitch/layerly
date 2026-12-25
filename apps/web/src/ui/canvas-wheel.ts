import type { Camera, WheelInput } from '@design-studio/editor-engine';

const LINE_HEIGHT = 16;

/** Moves and zooms a canvas with a mouse wheel or a trackpad. Returns how to stop that. */
export function listenToWheel(
  element: HTMLElement,
  camera: Camera,
  onWheel: (input: WheelInput) => void = (input) => camera.wheel(input),
): () => void {
  const at = (event: MouseEvent) => {
    const { left, top } = element.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const scroll = (event: WheelEvent) => {
    event.preventDefault();
    const units: Record<number, number> = {
      [WheelEvent.DOM_DELTA_LINE]: LINE_HEIGHT,
      [WheelEvent.DOM_DELTA_PAGE]: element.clientHeight,
    };
    const unit = units[event.deltaMode] ?? 1;
    onWheel({
      ...at(event),
      deltaX: event.deltaX * unit,
      deltaY: event.deltaY * unit,
      mod: event.ctrlKey || event.metaKey,
      isPinch: event.ctrlKey,
      shift: event.shiftKey,
    });
  };
  // Safari reports pinching with its own events, which say how far the fingers are apart by now.
  let zoomBefore = 1;
  const pinch = (event: Event) => {
    event.preventDefault();
    if (event.type === 'gesturestart') zoomBefore = camera.value.zoom;
    if (event.type !== 'gesturechange') return;
    const { scale } = event as Event & { scale: number };
    camera.zoomTo(zoomBefore * scale, at(event as MouseEvent));
  };
  const pinchEvents = ['gesturestart', 'gesturechange', 'gestureend'];
  element.addEventListener('wheel', scroll, { passive: false });
  for (const type of pinchEvents) element.addEventListener(type, pinch);
  return () => {
    element.removeEventListener('wheel', scroll);
    for (const type of pinchEvents) element.removeEventListener(type, pinch);
  };
}
