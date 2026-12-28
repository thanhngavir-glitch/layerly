import { formatKeys, isMac } from '@design-studio/editor-engine';
import type { Effect } from '@design-studio/effects';
import { errorMessage } from '../../app/api.js';
import type { MenuItem } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { download } from '../psd-library/library.js';
import type { PageEffects } from './page-effects.js';

export const copyEffect = (page: PageEffects, effect: Effect): void =>
  void page.duplicate(effect).catch((error: unknown) => showToast(errorMessage(error)));

/** What one can do with an effect. */
export function effectMenu(
  page: PageEffects,
  effect: Effect,
  { exportUrl, rename }: { exportUrl: string; rename?: () => void },
): MenuItem[] {
  const mac = isMac();
  const look: MenuItem[] = [
    { label: 'Zoom to effect', keys: formatKeys('⇧2', mac), run: () => page.zoomTo(effect) },
    { label: 'Export', run: () => download(exportUrl) },
  ];
  if (!page.mayEdit()) return look;
  return [
    ...(rename ? [{ label: 'Rename', run: rename }] : []),
    { label: 'Duplicate', keys: formatKeys('⌘D', mac), run: () => copyEffect(page, effect) },
    {
      label: effect.look.isHidden ? 'Show' : 'Hide',
      keys: formatKeys('⇧⌘H', mac),
      run: () => page.toggleHidden(effect),
    },
    'separator',
    {
      label: 'Bring forward',
      disabled: !page.canShift(effect, 1),
      run: () => page.shift(effect, 1),
    },
    {
      label: 'Send backward',
      disabled: !page.canShift(effect, -1),
      run: () => page.shift(effect, -1),
    },
    'separator',
    ...look,
    'separator',
    { label: 'Delete', danger: true, run: () => page.store.remove(effect.id) },
  ];
}
