import { walkNodes, type PsdNode } from '@design-studio/psd-io';
import { useMemo, useState } from 'react';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { searchKey } from '../../ui/search-key.js';
import { KIND_ICONS } from '../psd-viewer/kind-icons.js';
import type { PsdViewer } from '../psd-viewer/viewer.js';

/** More would only make the list slow. Typing a part of the name finds the others. */
const MOST_SHOWN = 300;

/** Finds one layer among many. The front one comes first, like in the list of layers. */
export function LayerPicker({
  viewer,
  atEffect,
  title,
  onPick,
  onClose,
}: {
  viewer: PsdViewer;
  /** The layers that can be seen where the effect is. Missing while that is found out. */
  atEffect?: readonly PsdNode[];
  title: string;
  onPick: (id: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const all = useMemo(() => [...walkNodes(viewer.nodes)].reverse(), [viewer]);
  const text = searchKey(query);
  const found = all.filter(({ node }) => searchKey(node.name).includes(text));
  const isAtEffect = new Set(atEffect?.map(({ id }) => id));
  const [near, others] = [true, false].map((isNear) =>
    found.filter(({ node }) => isAtEffect.has(node.id) === isNear),
  ) as [typeof found, typeof found];
  const row = ({ node, parents }: (typeof found)[number]) => (
    <button
      key={node.id}
      type="button"
      role="option"
      aria-selected={false}
      aria-label={node.name}
      onClick={() => onPick(node.id)}
    >
      <span className="layer-picture__thumb">
        {node.picture ? (
          <img src={viewer.urlOf(node.picture.hash)} alt="" loading="lazy" decoding="async" />
        ) : (
          <Icon name={KIND_ICONS[node.kind]} />
        )}
      </span>
      <span className="layer-picker__text">
        <span>{node.name}</span>
        <small>{parents.map(({ name }) => name).join(' / ') || 'Not in a group'}</small>
      </span>
    </button>
  );
  const group = (name: string, rows: typeof found) =>
    rows.length > 0 && (
      <div role="group" aria-label={name}>
        <h3>{name}</h3>
        {rows.slice(0, MOST_SHOWN).map(row)}
      </div>
    );
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="field layer-search">
        <Icon name="search" />
        <input
          type="search"
          autoFocus
          value={query}
          placeholder="Name of the layer"
          aria-label="Name of the layer"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const [first] = [...near, ...others];
            if (event.key === 'Enter' && query && first) onPick(first.node.id);
          }}
        />
      </div>
      <div className="layer-picker" role="listbox" aria-label="Layers">
        {atEffect ? (
          <>
            {group('Where the effect is', near)}
            {group('Other layers', others)}
          </>
        ) : (
          <p className="ps__hint" role="status">
            Looking for the layers under the effect…
          </p>
        )}
        {found.length === 0 && <p className="ps__hint">No layer has this name.</p>}
        {others.length > MOST_SHOWN && (
          <p className="ps__hint">Type a part of the name to find the other layers.</p>
        )}
      </div>
    </Dialog>
  );
}
