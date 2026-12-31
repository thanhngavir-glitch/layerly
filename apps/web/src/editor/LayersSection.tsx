import { isInsideInstance } from '@design-studio/document';
import type { SceneNode } from '@design-studio/scene';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Icon, type IconName } from '../ui/Icon.js';
import { openMenuAt } from '../ui/Menu.js';
import { RenameInput } from '../ui/RenameInput.js';
import { useSignal } from '../ui/use-signal.js';
import { dropTargetAt, layerRows, type DropTarget, type LayerRow } from './layer-rows.js';
import { layerItems } from './menus.js';
import type { EditorSession } from './session.js';

const ROW_HEIGHT = 32;
/** Rows kept ready above and below the visible ones. */
const OVERSCAN = 6;
const DRAG_TYPE = 'application/x-design-studio-layers';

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

type Look = Pick<SceneNode, 'type' | 'properties'>;

export function iconOf({ type, properties }: Look, isOfPsd: boolean): IconName {
  if (isOfPsd && properties.psdLayer?.texts) return 'type';
  const isArrow = type === 'LINE' && properties.strokes.some(({ cap }) => cap.startsWith('ARROW'));
  if (type === 'RECTANGLE' && properties.fills.some((paint) => paint.type === 'IMAGE')) return 'image';
  return isArrow ? 'move-up-right' : (ICONS[type] ?? 'pen-line');
}

export function LayersSection({ session }: { session: EditorSession }) {
  const { controller } = session;
  const { scene, commands } = controller;
  const revision = useSignal(controller.revision);
  const selection = useSignal(controller.selection);
  const peers = useSignal(controller.presence.peers);
  const isOfPsd = useSignal(session.psd.state) !== undefined;
  const { renaming } = useSignal(session.layout);
  const visits = useSignal(session.search.visits);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [drop, setDrop] = useState<DropTarget>();
  const dragged = useRef<string[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ first: 0, count: 40 });

  const rows = useMemo(() => layerRows(scene, expanded), [scene, revision, expanded]);
  const selected = useMemo(() => new Set(selection.nodeIds), [selection]);
  const remote = useMemo(() => {
    const colors = new Map<string, number>();
    for (const peer of controller.presence.others())
      for (const id of peer.selection) colors.set(id, peer.color);
    return colors;
  }, [controller, peers]);

  const updateView = useCallback(() => {
    const { scrollTop, clientHeight } = scroller.current!;
    const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const count = Math.ceil(clientHeight / ROW_HEIGHT) + OVERSCAN * 2;
    setView((old) => (old.first === first && old.count === count ? old : { first, count }));
  }, []);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(updateView);
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, [updateView]);

  // A layer picked on the canvas opens its parents and scrolls into view.
  const revealed = useRef<string>(undefined);
  // Going to a search result does so again, also when its layer is selected already.
  useEffect(() => void (revealed.current = undefined), [visits]);
  useEffect(() => {
    const id = renaming ?? selection.anchor ?? selection.nodeIds[0];
    if (!id || !scene.getNode(id)) {
      revealed.current = undefined;
      return;
    }
    const parents = scene.pathTo(id).slice(0, -1);
    if (revealed.current !== id && parents.some((parent) => !expanded.has(parent)))
      return setExpanded(new Set([...expanded, ...parents]));
    if (revealed.current === id) return;
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) return;
    revealed.current = id;
    const element = scroller.current!;
    const top = index * ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight)
      element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    updateView();
  }, [selection, rows, renaming, visits]);

  const toggle = useCallback((id: string) => {
    setExpanded((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  /** Shift selects everything between the last picked layer and this one. */
  const pick = (id: string, event: MouseEvent) => {
    if (event.shiftKey && selection.anchor) {
      const from = rows.findIndex((row) => row.id === selection.anchor);
      const to = rows.findIndex((row) => row.id === id);
      if (from >= 0) {
        const range = rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => row.id);
        return controller.selection.set(range, selection.anchor);
      }
    }
    controller.selection.select(id, event.metaKey || event.ctrlKey);
  };

  const rowAt = (event: DragEvent) => {
    const { top } = scroller.current!.getBoundingClientRect();
    const position = (event.clientY - top + scroller.current!.scrollTop) / ROW_HEIGHT;
    const index = Math.floor(position);
    const row = rows[index];
    if (row) return dropTargetAt(scene, row, position - index, dragged.current);
    // Below the last row means behind everything on the page.
    const last = rows.at(-1);
    return last && { parentId: scene.pageId, index: 0, row: last.id, place: 'after' as const };
  };
  const onDragOver = (event: DragEvent) => {
    if (dragged.current.length === 0) return;
    const target = rowAt(event);
    setDrop((old) =>
      old?.row === target?.row && old?.place === target?.place ? old : target,
    );
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const target = rowAt(event);
    const ids = dragged.current;
    endDrag();
    if (!target || ids.length === 0) return;
    commands.reparent(ids, target.parentId, target.index);
    if (target.place === 'inside') setExpanded((old) => new Set(old).add(target.parentId!));
  };
  const endDrag = () => {
    dragged.current = [];
    setDrop(undefined);
  };

  /** The component names the layers of its instances. */
  const rename = (id: string) => !isInsideInstance(id) && session.changeLayout({ renaming: id });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey) return;
    const at = rows.findIndex((row) => row.id === (selection.anchor ?? selection.nodeIds[0]));
    const row = rows[at];
    const go = (index: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, index))];
      if (next) controller.selection.set([next.id]);
    };
    const handled: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => go(at - 1),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      ArrowRight: () => row?.hasChildren && (row.isExpanded ? go(at + 1) : toggle(row.id)),
      ArrowLeft: () => {
        if (row?.isExpanded) toggle(row.id);
        else controller.selectParent();
      },
      Enter: () => row && rename(row.id),
      F2: () => row && rename(row.id),
    };
    if (!handled[event.key]) return;
    event.preventDefault();
    handled[event.key]!();
  };

  const actions = useRef<RowActions>(null!);
  actions.current = {
    pick,
    toggle,
    startDrag: (id, event) => {
      if (!selected.has(id)) controller.selection.set([id]);
      dragged.current = selected.has(id) ? [...selection.nodeIds] : [id];
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(DRAG_TYPE, dragged.current.join(' '));
    },
    openMenu: (id, event) => {
      event.preventDefault();
      if (!selected.has(id)) controller.selection.set([id]);
      openMenuAt(event.clientX, event.clientY, layerItems(session));
    },
    rename,
    finishRename: (id, name) => {
      if (name) commands.rename(id, name);
      session.changeLayout({ renaming: undefined });
      session.focusCanvas();
    },
    toggleVisible: (id) => commands.toggleVisible([id]),
    toggleLocked: (id) => commands.toggleLocked([id]),
    focusCanvas: session.focusCanvas,
  };

  const shown = rows.slice(view.first, view.first + view.count);
  return (
    <section className="layers" aria-label="Layers">
      <div className="sec-head">
        <span className="title">Layers</span>
      </div>
      <div ref={scroller} className="layers__scroll" onScroll={updateView}>
        <div
          className="tree"
          role="tree"
          aria-label="Layers"
          aria-multiselectable="true"
          data-testid="layers-panel"
          tabIndex={0}
          style={{ height: rows.length * ROW_HEIGHT }}
          onKeyDown={onKeyDown}
          onDragOver={onDragOver}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined);
          }}
          onDrop={onDrop}
          onDragEnd={endDrag}
        >
          {shown.map((row, index) => {
            const node = scene.getNode(row.id);
            if (!node) return null;
            const isSelected = selected.has(row.id);
            return (
              <Row
                key={row.id}
                {...row}
                top={(view.first + index) * ROW_HEIGHT}
                name={node.name}
                type={node.type}
                icon={iconOf(node, isOfPsd)}
                isVisible={node.properties.visible}
                isLocked={node.properties.locked}
                isSelected={isSelected}
                isInSelection={!isSelected && selected.size > 0 && scene.isWithin(row.id, selected)}
                remoteColor={remote.get(row.id)}
                drop={drop?.row === row.id ? drop.place : undefined}
                isRenaming={renaming === row.id}
                actions={actions}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}

type RowActions = {
  pick: (id: string, event: MouseEvent) => void;
  toggle: (id: string) => void;
  startDrag: (id: string, event: DragEvent) => void;
  openMenu: (id: string, event: MouseEvent) => void;
  rename: (id: string) => void;
  finishRename: (id: string, name: string | undefined) => void;
  toggleVisible: (id: string) => void;
  toggleLocked: (id: string) => void;
  focusCanvas: () => void;
};
type RowProps = LayerRow & {
  top: number;
  name: string;
  type: SceneNode['type'];
  icon: IconName;
  isVisible: boolean;
  isLocked: boolean;
  isSelected: boolean;
  isInSelection: boolean;
  remoteColor?: number;
  drop?: DropTarget['place'];
  isRenaming: boolean;
  actions: { current: RowActions };
};

const Row = memo(function Row(props: RowProps) {
  const { id, depth, hasChildren, isExpanded, top, name, isSelected, remoteColor, drop } = props;
  const { isVisible, isLocked } = props;
  const actions = () => props.actions.current;
  const classes = ['layer'];
  if (isSelected) classes.push('is-selected');
  if (props.isInSelection) classes.push('is-in-selection');
  if (!isVisible) classes.push('is-hidden');
  if (isLocked) classes.push('is-locked');
  if (remoteColor !== undefined) classes.push('is-remote-selected');
  if (drop) classes.push(`drop-${drop}`);
  const style = {
    top,
    '--depth': depth,
    ...(remoteColor !== undefined && { '--remote': `var(--mp-${remoteColor + 1})` }),
  } as CSSProperties;
  return (
    <div
      className={classes.join(' ')}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={isSelected}
      aria-expanded={hasChildren ? isExpanded : undefined}
      aria-label={name}
      data-type={props.type.toLowerCase().replace('_', '-')}
      data-depth={depth}
      data-layer-id={id}
      style={style}
      draggable={!props.isRenaming && !isInsideInstance(id)}
      onClick={(event) => {
        actions().pick(id, event);
        actions().focusCanvas();
      }}
      onDoubleClick={() => actions().rename(id)}
      onContextMenu={(event) => actions().openMenu(id, event)}
      onDragStart={(event) => actions().startDrag(id, event)}
    >
      <span
        className={`layer__twisty${hasChildren ? '' : ' is-empty'}`}
        onClick={(event) => {
          event.stopPropagation();
          if (hasChildren) actions().toggle(id);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <Icon name="chevron-right" />
      </span>
      <span className="layer__icon">
        <Icon name={props.icon} />
      </span>
      {props.isRenaming ? (
        <RenameInput
          className="layer__rename"
          label="Layer name"
          value={name}
          onDone={(name) => actions().finishRename(id, name)}
        />
      ) : (
        <span className="layer__name">{name}</span>
      )}
      {!props.isRenaming && (
        <span className="layer__actions" onDoubleClick={(event) => event.stopPropagation()}>
          <button
            className="icon-btn act-lock"
            type="button"
            tabIndex={-1}
            aria-label={isLocked ? 'Unlock' : 'Lock'}
            data-tip={isLocked ? 'Unlock' : 'Lock'}
            onClick={(event) => {
              event.stopPropagation();
              actions().toggleLocked(id);
            }}
          >
            <Icon name={isLocked ? 'lock' : 'lock-open'} />
          </button>
          <button
            className="icon-btn act-eye"
            type="button"
            tabIndex={-1}
            aria-label={isVisible ? 'Hide' : 'Show'}
            data-tip={isVisible ? 'Hide' : 'Show'}
            onClick={(event) => {
              event.stopPropagation();
              actions().toggleVisible(id);
            }}
          >
            <Icon name={isVisible ? 'eye' : 'eye-off'} />
          </button>
        </span>
      )}
    </div>
  );
});
