import type { PsdNodeKind } from '@design-studio/psd-io';
import type { IconName } from '../../ui/Icon.js';

export const KIND_ICONS: Record<PsdNodeKind, IconName> = {
  group: 'folder',
  pixel: 'image',
  text: 'type',
  shape: 'square',
  smart: 'component',
  fill: 'paint-bucket',
  adjustment: 'blend',
};
