import { navigate } from '../../app/router.js';
import { Icon } from '../../ui/Icon.js';
import type { PsdFile } from '../psd-library/library.js';
import './plane.css';

/** On the card of a file that changed for somebody who does a task. Leads to telling them. */
export function ChangeChip({ psd }: { psd: PsdFile }) {
  if (!psd.isChangedForTask || psd.role !== 'editor') return null;
  return (
    <button
      className="change-chip"
      type="button"
      data-tip="Tell the developer what changed"
      onClick={(event) => {
        event.stopPropagation();
        navigate(`/psd/${psd.id}?tell`);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Icon name="bell" />
      Change
    </button>
  );
}
