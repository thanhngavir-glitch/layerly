import { Icon } from '../../ui/Icon.js';
import { counted, type PsdFile } from '../psd-library/library.js';

/** Says on the card of a file that effects lie on it. */
export function EffectsChip({ psd }: { psd: PsdFile }) {
  if (psd.effectCount === 0) return null;
  return (
    <span className="sync-chip" data-tip="They play when the file is open">
      <Icon name="sparkles" />
      {counted(psd.effectCount, 'effect')}
    </span>
  );
}
