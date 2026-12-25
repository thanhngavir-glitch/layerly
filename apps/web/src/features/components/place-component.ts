import type { Point } from '@design-studio/geometry';
import type { EditorSession } from '../../editor/session.js';
import { showToast } from '../../ui/Toast.js';

/** Marks a drag of a component. Which one is kept here, as a drag only shows its types. */
const COMPONENT_TYPE = 'application/x-design-studio-component';
const STEP = 20;
let dragged: string | undefined;

export function startComponentDrag(data: DataTransfer, component: string): void {
  dragged = component;
  data.effectAllowed = 'copy';
  data.setData(COMPONENT_TYPE, component);
}

/** The component that was dropped, if it was one. */
export function droppedComponent(data: DataTransfer): string | undefined {
  return data.types.includes(COMPONENT_TYPE) ? dragged : undefined;
}

/** Adds an instance around a point of the page, or where there is room in the middle of the view. */
export function placeComponent(session: EditorSession, component: string, at?: Point): void {
  const { controller } = session;
  const id = controller.commands.components.placeAt(component, at ?? freePlace(session, component));
  if (!id) showToast('This component is no longer in the file.');
}

/** Clicking several times does not put one instance exactly on top of the other. */
function freePlace({ controller }: EditorSession, component: string): Point {
  const { scene } = controller;
  const { x, y, width, height } = controller.visibleArea();
  const center = { x: x + width / 2, y: y + height / 2 };
  const taken: Point[] = [];
  const visit = (id: string) => {
    const node = scene.getNode(id);
    if (!node) return;
    if (node.component === undefined) return node.children.forEach(visit);
    const { bounds } = node;
    if (node.component === component)
      taken.push({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  };
  scene.topLevel().forEach(visit);
  // Instances are put on whole pixels, so their middle can be a little off.
  while (taken.some((point) => Math.abs(point.x - center.x) <= 1 && Math.abs(point.y - center.y) <= 1)) {
    center.x += STEP;
    center.y += STEP;
  }
  return center;
}
