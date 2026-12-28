import { walkNodes, type PsdNode } from '@design-studio/psd-io';
import { useMemo, useState } from 'react';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { searchKey } from '../../ui/search-key.js';
import { KIND_ICONS } from '../psd-viewer/kind-icons.js';

/** More would only make the list slow. Typing a part of the name finds the others. */
const MOST_SHOWN = 300;

/** Finds one layer among many. The front one comes first, like in the list of layers. */
export function LayerPicker({
  nodes,
  title,
  onPick,
  onClose,
}: {
  nodes: readonly PsdNode[];
  title: string;
  onPick: (id: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const all = useMemo(() => [...walkNodes(nodes)].reverse(), [nodes]);
  const text = searchKey(query.trim());
  const found = all.filter(({ node }) => searchKey(node.name).includes(text));
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="field">
        <Icon name="search" />
        <input
          type="search"
          autoFocus
          value={query}
          placeholder="Name of the layer"
          aria-label="Name of the layer"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const [first] = found;
            if (event.key === 'Enter' && query && first) onPick(first.node.id);
          }}
        />
      </div>
      <div className="layer-picker" role="listbox" aria-label="Layers">
        {found.slice(0, MOST_SHOWN).map(({ node, parents }) => (
          <button
            key={node.id}
            type="button"
            role="option"
            aria-selected={false}
            aria-label={node.name}
            onClick={() => onPick(node.id)}
          >
            <Icon name={KIND_ICONS[node.kind]} />
            <span>{node.name}</span>
            <small>{parents.map(({ name }) => name).join(' / ')}</small>
          </button>
        ))}
        {found.length === 0 && <p className="ps__hint">No layer has this name.</p>}
        {found.length > MOST_SHOWN && (
          <p className="ps__hint">Type a part of the name to find the other layers.</p>
        )}
      </div>
    </Dialog>
  );
}
