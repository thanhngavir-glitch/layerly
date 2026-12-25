import type { PsdManifest, PsdNode } from '@design-studio/psd-io';
import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Icon } from '../../ui/Icon.js';
import { useVisibleRows } from '../../ui/use-visible-rows.js';
import { fileUrl, type PsdFile } from '../psd-library/library.js';
import { KIND_ICONS } from '../psd-viewer/kind-icons.js';
import { libraryRows, type LibraryRow } from './library-rows.js';
import { startLibraryDrag, type LibraryItem } from './place-layers.js';

const ROW_HEIGHT = 40;

/** The layers of a file in the library, to be dragged into a design file. */
export function LibraryLayers({
  file,
  manifest,
  onPlace,
}: {
  file: PsdFile;
  manifest: PsdManifest;
  /** Puts something in the middle of the view. */
  onPlace: (item: LibraryItem) => void;
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => {
    // One group around everything would only be in the way.
    const [only] = manifest.children;
    return new Set(manifest.children.length === 1 && only?.children ? [only.id] : []);
  });
  const [picked, setPicked] = useState<{ ids: ReadonlySet<number>; anchor?: number }>({
    ids: new Set(),
  });
  const rows = useMemo(
    () => libraryRows(manifest.children, expanded, query),
    [manifest, expanded, query],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const { view, update } = useVisibleRows(scroller, ROW_HEIGHT);

  const toggle = (id: number) => {
    const next = new Set(expanded);
    if (!next.delete(id)) next.add(id);
    setExpanded(next);
  };
  const pickOnly = (id: number) => setPicked({ ids: new Set([id]), anchor: id });
  const pick = (id: number, event: MouseEvent) => {
    const from = rows.findIndex(({ node }) => node.id === picked.anchor);
    if (event.shiftKey && from >= 0) {
      const to = rows.findIndex(({ node }) => node.id === id);
      const range = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
      return setPicked({ ids: new Set(range.map(({ node }) => node.id)), anchor: picked.anchor });
    }
    if (!event.metaKey && !event.ctrlKey) return pickOnly(id);
    const ids = new Set(picked.ids);
    if (!ids.delete(id)) ids.add(id);
    setPicked({ ids, anchor: id });
  };
  const itemOf = (id: number): LibraryItem => ({
    file,
    manifest,
    ids: picked.ids.has(id) ? picked.ids : new Set([id]),
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey) return;
    const at = rows.findIndex(({ node }) => node.id === picked.anchor);
    const row = rows[at];
    const go = (index: number) => {
      const next = Math.max(0, Math.min(rows.length - 1, index));
      if (!rows[next]) return;
      pickOnly(rows[next].node.id);
      const element = scroller.current!;
      const top = next * ROW_HEIGHT;
      if (top < element.scrollTop) element.scrollTop = top;
      else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight)
        element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    };
    const handled: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => go(at - 1),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      ArrowRight: () => row?.node.children?.length && !row.isExpanded && toggle(row.node.id),
      ArrowLeft: () => row?.isExpanded && toggle(row.node.id),
      Enter: () => row && onPlace(itemOf(row.node.id)),
    };
    if (!handled[event.key]) return;
    event.preventDefault();
    handled[event.key]!();
  };

  return (
    <>
      <label className="field field--text library__search">
        <span className="field__label">
          <Icon name="search" />
        </span>
        <input
          type="search"
          aria-label="Search layers"
          placeholder="Search layers"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div
        className="library__item library__whole"
        role="button"
        tabIndex={0}
        aria-label={`Whole file ${file.name}`}
        data-tip="Drag it in, or double-click, to get a frame with all layers"
        draggable
        onDragStart={(event) => startLibraryDrag(event.dataTransfer, { file, manifest })}
        onDoubleClick={() => onPlace({ file, manifest })}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          onPlace({ file, manifest });
        }}
      >
        <span className="library__thumb">
          <img src={fileUrl(file, 'thumbnail')} alt="" draggable={false} />
        </span>
        <span className="library__text">
          <span>Whole file</span>
          <small>{`Frame, ${manifest.width} × ${manifest.height}`}</small>
        </span>
      </div>
      <div ref={scroller} className="layers__scroll" onScroll={update}>
        <div
          className="tree"
          role="tree"
          aria-label="Layers in the library"
          aria-multiselectable="true"
          data-testid="library-layers"
          tabIndex={0}
          style={{ height: rows.length * ROW_HEIGHT }}
          onKeyDown={onKeyDown}
        >
          {rows.slice(view.first, view.first + view.count).map((row, index) => (
            <Row
              key={row.node.id}
              {...row}
              top={(view.first + index) * ROW_HEIGHT}
              psdId={file.id}
              isPicked={picked.ids.has(row.node.id)}
              onPick={(event) => pick(row.node.id, event)}
              onToggle={() => toggle(row.node.id)}
              onDragStart={(event) => {
                if (!picked.ids.has(row.node.id)) pickOnly(row.node.id);
                startLibraryDrag(event.dataTransfer, itemOf(row.node.id));
              }}
              onPlace={() => onPlace(itemOf(row.node.id))}
            />
          ))}
        </div>
        {rows.length === 0 && <p className="ps__hint">No layer has this in its name.</p>}
      </div>
    </>
  );
}

function Row({
  node,
  depth,
  isExpanded,
  isHidden,
  group,
  top,
  psdId,
  isPicked,
  onPick,
  onToggle,
  onDragStart,
  onPlace,
}: LibraryRow & {
  top: number;
  psdId: string;
  isPicked: boolean;
  onPick: (event: MouseEvent) => void;
  onToggle: () => void;
  onDragStart: (event: DragEvent) => void;
  onPlace: () => void;
}) {
  const canExpand = Boolean(node.children?.length) && group === undefined;
  return (
    <div
      className={`layer${isPicked ? ' is-selected' : ''}${isHidden ? ' is-hidden' : ''}`}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={isPicked}
      aria-expanded={canExpand ? isExpanded : undefined}
      aria-label={node.name}
      style={{ top, '--depth': depth } as CSSProperties}
      draggable
      onClick={onPick}
      onDoubleClick={onPlace}
      onDragStart={onDragStart}
    >
      <span
        className={`layer__twisty${canExpand ? '' : ' is-empty'}`}
        onClick={(event) => {
          event.stopPropagation();
          if (canExpand) onToggle();
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <Icon name="chevron-right" />
      </span>
      <Thumbnail node={node} psdId={psdId} />
      <span className="layer__name">
        {node.name}
        {group !== undefined && <small> in {group}</small>}
      </span>
      {isHidden && (
        <span className="layer__lock" role="img" aria-label="Hidden in the file">
          <Icon name="eye-off" />
        </span>
      )}
    </div>
  );
}

function Thumbnail({ node: { picture, kind }, psdId }: { node: PsdNode; psdId: string }) {
  return (
    <span className="library__thumb">
      {picture ? (
        <img
          src={`/api/psds/${psdId}/pictures/${picture.hash}?v=${picture.hash}`}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
        />
      ) : (
        <Icon name={KIND_ICONS[kind]} />
      )}
    </span>
  );
}
