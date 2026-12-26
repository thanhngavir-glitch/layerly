import {
  applyMatrix,
  intersectsRect,
  rectCorners,
  transformRect,
  multiplyMatrix,
  scaleMatrix,
  translateMatrix,
  type Matrix,
  type Point,
  type Rect,
} from '@design-studio/geometry';
import { isInsideInstance } from '@design-studio/document';
import type { OverlayItem, Rgba } from '@design-studio/renderer-api';
import { DEGREES } from '@design-studio/geometry';
import { pathForNode, type SceneNode } from '@design-studio/scene';
import type { EditorController } from './controller.js';
import { lineEndsInWorld, selectionFrame } from './selection-frame.js';
import { toolById } from './tools.js';

/** The colours of everything drawn above the document. They come from the app's theme. */
export type OverlayPalette = {
  selection: Rgba;
  badge: Rgba;
  /** For components, their instances and everything inside of an instance. */
  component: Rgba;
  componentBadge: Rgba;
  componentLabel: Rgba;
  onBadge: Rgba;
  frameLabel: Rgba;
  sectionLabel: Rgba;
  sectionLabelBackground: Rgba;
  /** One per presence colour. */
  peers: Rgba[];
  onPeer: Rgba;
};

export type FrameLabel = { id: string; box: Rect; item: OverlayItem };

const LABEL_HEIGHT = 16;
const LABEL_GAP = 4;
const SECTION_LABEL_INSET = 8;
const HANDLE_SIZE = 8;
/** Drawing thousands of outlines tells nothing more than the box around them. */
const MAX_OUTLINES = 500;
const BLACK: Rgba = [0, 0, 0, 1];
export const DEFAULT_PALETTE: OverlayPalette = {
  selection: [0.05, 0.58, 0.95, 1],
  badge: [0.04, 0.44, 0.77, 1],
  component: [0.63, 0.42, 0.98, 1],
  componentBadge: [0.55, 0.31, 0.94, 1],
  componentLabel: [0.69, 0.54, 1, 1],
  onBadge: [1, 1, 1, 1],
  frameLabel: [0.7, 0.7, 0.7, 1],
  sectionLabel: [0.96, 0.96, 0.96, 1],
  sectionLabelBackground: [0.26, 0.26, 0.26, 1],
  peers: [BLACK, BLACK, BLACK, BLACK, BLACK, BLACK, BLACK],
  onPeer: [1, 1, 1, 1],
};

export function toScreen(controller: EditorController): Matrix {
  const { x, y, zoom } = controller.camera.value;
  return multiplyMatrix(scaleMatrix(zoom), translateMatrix(-x, -y));
}

/** Names above the frames on the page, which can be clicked to select the frame. */
export function frameLabels(controller: EditorController): FrameLabel[] {
  const { palette, view, selection } = controller;
  const screen = toScreen(controller);
  const visible = { x: 0, y: 0, width: view.width, height: view.height };
  const labels: FrameLabel[] = [];
  for (const { id, name, bounds, isSection, isComponent } of controller.labelledFrames()) {
    const box = transformRect(screen, bounds);
    const room = isSection ? box.width - SECTION_LABEL_INSET * 2 : box.width;
    if (room < 16 || !intersectsRect({ ...box, y: box.y - 24, height: box.height + 24 }, visible))
      continue;
    const isSelected = selection.has(id) || controller.hover.value === id;
    const position = isSection
      ? { x: box.x + SECTION_LABEL_INSET, y: box.y + SECTION_LABEL_INSET }
      : { x: box.x, y: box.y - LABEL_HEIGHT - LABEL_GAP };
    const width = Math.min(room, controller.measureLabel(name) + (isSection ? 12 : 0));
    labels.push({
      id,
      box: { ...position, width, height: LABEL_HEIGHT },
      item: isSection
        ? {
            kind: 'label',
            text: name,
            position,
            color: palette.sectionLabel,
            background: palette.sectionLabelBackground,
            maxWidth: Math.max(8, room - 12),
            padding: 6,
            radius: 4,
          }
        : {
            kind: 'label',
            text: name,
            position,
            color: isComponent
              ? palette.componentLabel
              : isSelected
                ? palette.selection
                : palette.frameLabel,
            maxWidth: room,
          },
    });
  }
  return labels;
}

function outlineOf(node: SceneNode, screen: Matrix, color: Rgba, width = 1): OverlayItem {
  const transform = multiplyMatrix(screen, node.transform);
  if (node.type === 'LINE') {
    const path = pathForNode(node.type, node.properties)!;
    return { kind: 'path', path, transform, color, width };
  }
  const points = rectCorners(node.box).map((corner) => applyMatrix(transform, corner));
  return { kind: 'outline', points, color, width };
}

export function buildOverlay(controller: EditorController): OverlayItem[] {
  const { palette, scene, presence, gesture } = controller;
  const screen = toScreen(controller);
  const items: OverlayItem[] = frameLabels(controller).map((label) => label.item);
  const others = presence.others().filter((peer) => peer.pageId === scene.pageId);

  for (const peer of others) {
    const color = palette.peers[peer.color % palette.peers.length]!;
    let isNamed = false;
    for (const id of peer.selection) {
      const node = scene.getNode(id);
      if (!node?.visible) continue;
      items.push(outlineOf(node, screen, color, 1.5));
      if (isNamed) continue;
      isNamed = true;
      const box = transformRect(screen, node.bounds);
      items.push({
        kind: 'label',
        text: peer.user.name,
        position: { x: box.x - 1, y: box.y - LABEL_HEIGHT - 2 },
        color: palette.onPeer,
        background: color,
        padding: 5,
        radius: 3,
        bold: true,
      });
    }
  }

  const hovered = controller.hover.value ? scene.getNode(controller.hover.value) : undefined;
  if (hovered?.visible && !gesture && !controller.selection.has(hovered.id))
    items.push(outlineOf(hovered, screen, colorOf(hovered, palette), 2));

  if (controller.mode) items.push(...controller.mode.overlay());
  else items.push(...selectionItems(controller, screen));

  if (controller.marquee)
    items.push({
      kind: 'outline',
      points: rectCorners(transformRect(screen, controller.marquee)),
      color: palette.selection,
      fill: [...(palette.selection.slice(0, 3) as [number, number, number]), 0.1],
    });

  if (controller.sketch) {
    const { points, isArea } = controller.sketch;
    const [r, g, b] = palette.selection;
    items.push({
      kind: 'outline',
      points: points.map((point) => applyMatrix(screen, point)),
      closed: isArea,
      color: palette.selection,
      ...(isArea ? { fill: [r, g, b, 0.1] as Rgba } : {}),
    });
  }

  if (controller.settings.value.showCursors)
    for (const peer of others)
      if (peer.cursor)
        items.push({
          kind: 'cursor',
          position: applyMatrix(screen, peer.cursor),
          color: palette.peers[peer.color % palette.peers.length]!,
          textColor: palette.onPeer,
          label: peer.user.name,
        });
  return items;
}

/** Components and what comes from them have a colour of their own wherever they are shown. */
export const belongsToComponent = ({ id, type, component }: SceneNode): boolean =>
  component !== undefined || type === 'COMPONENT' || type === 'COMPONENT_SET' || isInsideInstance(id);

const colorOf = (node: SceneNode, palette: OverlayPalette): Rgba =>
  belongsToComponent(node) ? palette.component : palette.selection;

function selectionItems(controller: EditorController, screen: Matrix): OverlayItem[] {
  const { palette, gesture } = controller;
  const nodes = controller.selectedNodes().filter((node) => node.visible);
  const isOfComponent = nodes.length > 0 && nodes.every(belongsToComponent);
  const color = isOfComponent ? palette.component : palette.selection;
  const items: OverlayItem[] = [];
  const frame = selectionFrame(controller);
  const isSingle = nodes.length === 1;
  if (nodes.length <= MAX_OUTLINES)
    items.push(...nodes.map((node) => outlineOf(node, screen, colorOf(node, palette))));
  if (!frame) return items;

  const transform = multiplyMatrix(screen, frame.transform);
  const corners = rectCorners(frame.box).map((corner) => applyMatrix(transform, corner));
  if (!isSingle) items.push({ kind: 'outline', points: corners, color });
  if (gesture?.hidesHandles) return items;

  const handle = (center: Point, round = false): OverlayItem => ({
    kind: 'handle',
    center,
    size: HANDLE_SIZE,
    round,
    angle: round ? 0 : Math.atan2(transform[1], transform[0]) / DEGREES,
    color,
  });
  // With a tool that draws, dragging a handle would draw as well.
  const isDrawing = toolById(controller.activeTool).canRepeat;
  if (!isDrawing && frame.line)
    items.push(...lineEndsInWorld(frame.line).map((end) => handle(applyMatrix(screen, end), true)));
  else if (!isDrawing && !frame.isFixed) items.push(...corners.map((corner) => handle(corner)));

  const around = transformRect(transform, frame.box);
  const length = (value: number) => String(Math.round(value * 100) / 100);
  items.push({
    kind: 'label',
    text: `${length(frame.box.width)} × ${length(frame.box.height)}`,
    position: { x: around.x + around.width / 2, y: around.y + around.height + 8 },
    align: 'center',
    color: palette.onBadge,
    background: isOfComponent ? palette.componentBadge : palette.badge,
    padding: 5,
    radius: 3,
  });
  return items;
}
