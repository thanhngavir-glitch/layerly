import type { SceneNode } from '@design-studio/scene';
import type { IconName } from '../ui/Icon.js';

const ICONS: Partial<Record<SceneNode['type'], IconName>> = {
  FRAME: 'frame',
  GROUP: 'group',
  SECTION: 'square-dashed',
  RECTANGLE: 'square',
  ELLIPSE: 'circle',
  POLYGON: 'triangle',
  STAR: 'star',
  LINE: 'minus',
  TEXT: 'type',
  STICKY: 'file',
  COMPONENT: 'component',
  COMPONENT_SET: 'component',
  INSTANCE: 'diamond',
};

export function iconOf(
  { type, properties }: Pick<SceneNode, 'type' | 'properties'>,
  isOfPsd: boolean,
): IconName {
  if (isOfPsd && properties.psdLayer?.texts) return 'type';
  const isArrow = type === 'LINE' && properties.strokes.some(({ cap }) => cap.startsWith('ARROW'));
  if (type === 'RECTANGLE' && properties.fills.some((paint) => paint.type === 'IMAGE')) return 'image';
  return isArrow ? 'move-up-right' : (ICONS[type] ?? 'pen-line');
}
