import type { NodeProperties, NodeType, Paint } from '@design-studio/document';

export type ToolId =
  | 'move'
  | 'hand'
  | 'scale'
  | 'frame'
  | 'section'
  | 'rectangle'
  | 'line'
  | 'arrow'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'pen'
  | 'pencil'
  | 'text'
  | 'comment';
export type ToolGroup = 'move' | 'region' | 'shape' | 'creation' | 'text' | 'comment';
export type ToolDefinition = {
  id: ToolId;
  label: string;
  group: ToolGroup;
  /** Written the way the shortcut sheet shows it. */
  shortcut: string;
  /** What dragging on the canvas creates. */
  nodeType?: NodeType;
  /** Can stay selected after use, to draw one after another. */
  canRepeat?: boolean;
};

export const TOOL_REGISTRY: ToolDefinition[] = [
  { id: 'move', label: 'Move', group: 'move', shortcut: 'V' },
  { id: 'hand', label: 'Hand', group: 'move', shortcut: 'H' },
  { id: 'scale', label: 'Scale', group: 'move', shortcut: 'K' },
  {
    id: 'frame',
    label: 'Frame',
    group: 'region',
    shortcut: 'F',
    nodeType: 'FRAME',
    canRepeat: true,
  },
  {
    id: 'section',
    label: 'Section',
    group: 'region',
    shortcut: '⇧S',
    nodeType: 'SECTION',
    canRepeat: true,
  },
  {
    id: 'rectangle',
    label: 'Rectangle',
    group: 'shape',
    shortcut: 'R',
    nodeType: 'RECTANGLE',
    canRepeat: true,
  },
  { id: 'line', label: 'Line', group: 'shape', shortcut: 'L', nodeType: 'LINE', canRepeat: true },
  {
    id: 'arrow',
    label: 'Arrow',
    group: 'shape',
    shortcut: '⇧L',
    nodeType: 'LINE',
    canRepeat: true,
  },
  {
    id: 'ellipse',
    label: 'Ellipse',
    group: 'shape',
    shortcut: 'O',
    nodeType: 'ELLIPSE',
    canRepeat: true,
  },
  {
    id: 'polygon',
    label: 'Polygon',
    group: 'shape',
    shortcut: '',
    nodeType: 'POLYGON',
    canRepeat: true,
  },
  { id: 'star', label: 'Star', group: 'shape', shortcut: '', nodeType: 'STAR', canRepeat: true },
  { id: 'pen', label: 'Pen', group: 'creation', shortcut: 'P' },
  { id: 'pencil', label: 'Pencil', group: 'creation', shortcut: '⇧P', canRepeat: true },
  { id: 'text', label: 'Text', group: 'text', shortcut: 'T', nodeType: 'TEXT' },
  { id: 'comment', label: 'Comment', group: 'comment', shortcut: 'C' },
];

export function toolById(id: ToolId): ToolDefinition {
  return TOOL_REGISTRY.find((tool) => tool.id === id)!;
}

export function solidPaint(r: number, g: number, b: number, a = 1): Paint {
  return {
    type: 'SOLID',
    color: { r, g, b, a },
    opacity: 1,
    blendMode: 'NORMAL',
    visible: true,
    stops: [],
  };
}

export function picturePaint(imageHash: string): Paint {
  return {
    type: 'IMAGE',
    imageHash,
    scaleMode: 'FILL',
    opacity: 1,
    blendMode: 'NORMAL',
    visible: true,
    stops: [],
  };
}

export function strokeOf(
  paint: Paint,
  weight = 1,
  change: Partial<NodeProperties['strokes'][number]> = {},
): NodeProperties['strokes'][number] {
  return {
    paints: [paint],
    weight,
    align: 'INSIDE',
    cap: 'NONE',
    join: 'MITER',
    dashPattern: [],
    ...change,
  };
}

const SHAPE_FILL = solidPaint(0.77, 0.77, 0.77);
const LINE_PAINT = solidPaint(0.47, 0.47, 0.47);

/** What a new layer looks like before the user changes anything. */
export function initialLook(type: NodeType): Partial<NodeProperties> {
  switch (type) {
    case 'FRAME':
      return { fills: [solidPaint(1, 1, 1)], clipContent: true };
    case 'SECTION':
      return {
        fills: [{ ...solidPaint(0.5, 0.5, 0.5), opacity: 0.08 }],
        strokes: [strokeOf(solidPaint(0.5, 0.5, 0.5), 1)],
        cornerRadius: 6,
      };
    case 'LINE':
    case 'VECTOR':
      return { strokes: [strokeOf(LINE_PAINT, 1, { align: 'CENTER' })] };
    case 'POLYGON':
      return { fills: [SHAPE_FILL], sides: 3 };
    case 'STAR':
      return { fills: [SHAPE_FILL], sides: 5, innerRadiusRatio: 0.382 };
    case 'TEXT':
      return { fills: [solidPaint(0, 0, 0)] };
    case 'GROUP':
      return {};
    default:
      return { fills: [SHAPE_FILL] };
  }
}

export function toolLook(tool: ToolId): Partial<NodeProperties> {
  const { nodeType, group } = toolById(tool);
  const look = initialLook(nodeType ?? (group === 'creation' ? 'VECTOR' : 'RECTANGLE'));
  if (tool === 'pencil')
    return { strokes: look.strokes!.map((stroke) => ({ ...stroke, cap: 'ROUND', join: 'ROUND' })) };
  if (tool !== 'arrow') return look;
  return { strokes: look.strokes!.map((stroke) => ({ ...stroke, cap: 'ARROW_LINES' })) };
}
