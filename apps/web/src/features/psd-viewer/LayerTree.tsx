import { Signal } from '@design-studio/editor-engine';
import type { Effect, PlacedEffect } from '@design-studio/effects';
import { warningText, type PsdNode } from '@design-studio/psd-io';
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Icon } from '../../ui/Icon.js';
import { openMenuAt, type MenuItem } from '../../ui/Menu.js';
import { useSignal } from '../../ui/use-signal.js';
import { useVisibleRows } from '../../ui/use-visible-rows.js';
import { EffectTreeRow } from '../psd-effects/EffectTreeRow.js';
import type { PageEffects } from '../psd-effects/page-effects.js';
import type { EffectDrop } from '../psd-effects/placing.js';
import { canDragOut, LAYERS_TYPE, setDownload, type PictureLink } from './drag-out.js';
import { KIND_ICONS } from './kind-icons.js';
import { treeDropAt, type DropMark, type TreeDrop } from './tree-drop.js';
import { isLayerRow, layerPosition, listRows, type ListRow, type TreeRow } from './tree-rows.js';
import type { PsdViewer } from './viewer.js';

const ROW_HEIGHT = 32;
const EFFECT_TYPE = 'application/x-layerly-effect';
/** Until the effects are there. */
const NOTHING_PLACED = new Signal<readonly PlacedEffect[]>([]);
const NOTHING_SELECTED = new Signal<string | undefined>(undefined);
/** Layers have numbers and effects have texts, so they are never mixed up. */
const keyOf = (row: ListRow): string | number =>
  isLayerRow(row) ? row.node.id : row.placed.effect.id;

/**
 * The layers of the file. They can be selected, switched on and off and put in another order for
 * as long as the page is open. Dragged out of the window, one becomes a picture. Effects are
 * between them where they are drawn, and moving those is saved for everybody.
 */
export function LayerTree({
  viewer,
  effects,
  effectMenuFor,
  linkOf,
  menuFor,
}: {
  viewer: PsdViewer;
  effects?: PageEffects;
  effectMenuFor: (effect: Effect) => MenuItem[];
  linkOf: (id: number) => PictureLink | undefined;
  menuFor: (id: number) => MenuItem[];
}) {
  const selection = useSignal(viewer.selection);
  const expanded = useSignal(viewer.expanded);
  const changes = useSignal(viewer.arrangement.changes);
  const nodes = useSignal(viewer.arrangement.nodes);
  const isMoved = useSignal(viewer.arrangement.isMoved);
  const placed = useSignal(effects?.stage.placed ?? NOTHING_PLACED);
  const selectedEffect = useSignal(effects?.store.selectedId ?? NOTHING_SELECTED);
  const scroller = useRef<HTMLDivElement>(null);
  const { view, update: updateView } = useVisibleRows(scroller, ROW_HEIGHT);
  const rows = useMemo(
    () => listRows(nodes, expanded, viewer.isVisible, placed),
    [viewer, nodes, expanded, changes, placed],
  );
  const dragged = useRef<ReadonlySet<number>>(undefined);
  /** How that looks. `source` is the row that was grabbed. */
  const [drag, setDrag] = useState<{ ids: ReadonlySet<number>; source: number }>();
  const [drop, setDrop] = useState<TreeDrop | EffectDrop>();
  const draggedEffect = useRef<Effect>(undefined);
  const [effectDrag, setEffectDrag] = useState<string>();

  // A layer picked on the canvas opens its groups and scrolls into view.
  const current = selection.ids.size === 1 ? [...selection.ids][0] : undefined;
  useEffect(() => {
    if (current !== undefined) viewer.reveal(current);
  }, [viewer, current]);
  // An effect that is selected, or goes into a group, opens that group as well. Somebody who closes
  // it afterwards wants it to stay closed.
  const groupAround = placed.find(({ effect }) => effect.id === selectedEffect)?.slot.parentId;
  useEffect(() => {
    if (groupAround === undefined) return;
    viewer.reveal(groupAround);
    if (!viewer.expanded.value.has(groupAround)) viewer.toggleExpanded(groupAround);
  }, [viewer, selectedEffect, groupAround]);
  const shownOne = current ?? selectedEffect;
  const revealed = useRef<string | number>(undefined);
  useEffect(() => {
    if (shownOne === revealed.current) return;
    const index = rows.findIndex((row) => keyOf(row) === shownOne);
    if (index < 0) {
      if (shownOne === undefined) revealed.current = undefined;
      return;
    }
    revealed.current = shownOne;
    const element = scroller.current!;
    const top = index * ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight)
      element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    updateView();
  }, [shownOne, rows]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey) return;
    const active = selectedEffect ?? selection.anchor ?? current;
    const at = rows.findIndex((row) => keyOf(row) === active);
    const found = rows[at];
    const row = found && isLayerRow(found) ? found : undefined;
    const placedHere = found && !isLayerRow(found) ? found.placed : undefined;
    const go = (index: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, index))];
      if (next && isLayerRow(next)) viewer.select([next.node.id]);
      else if (next) effects!.select(next.placed.effect.id);
    };
    const handled: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => go(at - 1),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      ArrowRight: () => {
        if (!row?.node.children?.length) return;
        if (row.isExpanded) go(at + 1);
        else viewer.toggleExpanded(row.node.id);
      },
      ArrowLeft: () => {
        if (row?.isExpanded) viewer.toggleExpanded(row.node.id);
        else if (placedHere?.slot.parentId !== undefined) viewer.select([placedHere.slot.parentId]);
        else viewer.selectParent();
      },
      ' ': () => {
        if (row) viewer.toggleVisible([row.node.id]);
        else if (placedHere && effects!.mayEdit()) effects!.toggleHidden(placedHere.effect);
      },
    };
    if (!handled[event.key]) return;
    event.preventDefault();
    event.stopPropagation();
    handled[event.key]!();
  };

  const positionOf = (event: DragEvent) => {
    const { top } = scroller.current!.getBoundingClientRect();
    return (event.clientY - top + scroller.current!.scrollTop) / ROW_HEIGHT;
  };
  const dropAt = (event: DragEvent) => {
    if (!dragged.current || !event.dataTransfer.types.includes(LAYERS_TYPE)) return undefined;
    const position = layerPosition(rows, positionOf(event));
    return treeDropAt(nodes, rows.filter(isLayerRow), position, dragged.current);
  };
  const effectDropAt = (event: DragEvent) => {
    const effect = draggedEffect.current;
    if (!effect || !event.dataTransfer.types.includes(EFFECT_TYPE)) return undefined;
    return effects?.dropAt(effect, rows, positionOf(event));
  };
  const onDragOver = (event: DragEvent) => {
    const target = dropAt(event) ?? effectDropAt(event);
    setDrop((old) => (old?.row === target?.row && old?.mark === target?.mark ? old : target));
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };
  const onDrop = (event: DragEvent) => {
    const effect = draggedEffect.current;
    const effectTarget = effectDropAt(event);
    const target = dropAt(event);
    const ids = dragged.current;
    endDrag();
    if (effect && effectTarget) {
      event.preventDefault();
      effects!.put(effect, effectTarget.place);
      viewer.focus();
    }
    if (!target || !ids) return;
    event.preventDefault();
    viewer.place(ids, target.place);
    viewer.focus();
  };
  const endDrag = () => {
    dragged.current = draggedEffect.current = undefined;
    setDrag(undefined);
    setEffectDrag(undefined);
    setDrop(undefined);
  };

  const actions = useRef<RowActions>(null!);
  actions.current = {
    pick: (id, event) => {
      if (event.shiftKey) viewer.selectRange(id);
      else if (event.metaKey || event.ctrlKey) viewer.toggleSelected(id);
      else viewer.select([id]);
      // As in the editor, so that the arrow keys move what was picked.
      viewer.focus();
    },
    startDrag: (id, event) => {
      const { ids } = viewer.selection.value;
      const all = ids.has(id) ? ids : new Set([id]);
      if (all !== ids) viewer.select(all);
      dragged.current = all;
      const { dataTransfer } = event;
      dataTransfer.effectAllowed = 'copyMove';
      dataTransfer.setData(LAYERS_TYPE, [...all].join(' '));
      // The browser can only make one file of a drag.
      const link = all.size === 1 && canDragOut() ? linkOf(id) : undefined;
      if (link) setDownload(dataTransfer, link);
      // Rows look different from now on, but the picture at the pointer should not.
      requestAnimationFrame(() => {
        if (dragged.current === all) setDrag({ ids: all, source: id });
      });
    },
    toggle: (id) => viewer.toggleExpanded(id),
    toggleVisible: (id) => {
      const { ids } = viewer.selection.value;
      viewer.toggleVisible(ids.has(id) ? [...ids] : [id]);
    },
    hover: (id) => viewer.hovered.publish(id),
    openMenu: (id, event) => {
      event.preventDefault();
      if (!viewer.selection.value.ids.has(id)) viewer.select([id]);
      openMenuAt(event.clientX, event.clientY, menuFor(id));
    },
  };

  const effectActions = {
    onPick: ({ id }: Effect) => {
      effects!.select(id);
      viewer.focus();
    },
    onToggle: (effect: Effect) => effects!.toggleHidden(effect),
    onMenu: (effect: Effect, event: MouseEvent) => {
      event.preventDefault();
      effects!.select(effect.id);
      openMenuAt(event.clientX, event.clientY, effectMenuFor(effect));
    },
    onDragStart: (effect: Effect, event: DragEvent) => {
      effects!.select(effect.id);
      draggedEffect.current = effect;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(EFFECT_TYPE, effect.id);
      requestAnimationFrame(() => {
        if (draggedEffect.current === effect) setEffectDrag(effect.id);
      });
    },
  };

  // The row that is dragged has to stay, or the browser would not tell when the drag ends.
  const sourceKey = drag?.source ?? effectDrag;
  const source = sourceKey === undefined ? -1 : rows.findIndex((row) => keyOf(row) === sourceKey);
  const shown = rows.map((_, index) => index).slice(view.first, view.first + view.count);
  if (source >= 0 && !shown.includes(source)) shown.push(source);
  return (
    <section className="layers" aria-label="Layers">
      <div className="sec-head">
        <span className="title">Layers</span>
      </div>
      {changes.size > 0 && (
        <ChangeNote
          text="Visibility changed"
          tip="Show the layers as in the file"
          onReset={() => viewer.arrangement.resetVisibility()}
        />
      )}
      {isMoved && (
        <ChangeNote
          text="Arrangement changed"
          tip="Put the layers back as in the file"
          onReset={() => viewer.arrangement.resetPlaces()}
        />
      )}
      <div
        ref={scroller}
        className="layers__scroll"
        onScroll={updateView}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined);
        }}
        onDrop={onDrop}
        onDragEnd={endDrag}
      >
        <div
          className="tree"
          role="tree"
          aria-label="Layers"
          aria-multiselectable="true"
          data-testid="layers-panel"
          tabIndex={0}
          style={{ height: rows.length * ROW_HEIGHT }}
          onKeyDown={onKeyDown}
          onPointerLeave={() => viewer.hovered.publish(undefined)}
        >
          {shown.map((index) => {
            const row = rows[index]!;
            if (!isLayerRow(row)) {
              const { id } = row.placed.effect;
              return (
                <EffectTreeRow
                  key={id}
                  row={row}
                  top={index * ROW_HEIGHT}
                  isSelected={id === selectedEffect}
                  isDragged={id === effectDrag}
                  drop={drop?.row === id ? drop.mark : undefined}
                  mayEdit={effects!.mayEdit()}
                  {...effectActions}
                />
              );
            }
            return (
              <Row
                key={row.node.id}
                {...row}
                top={index * ROW_HEIGHT}
                isVisible={viewer.isVisible(row.node)}
                isChanged={changes.has(row.node.id)}
                isSelected={selection.ids.has(row.node.id)}
                isDragged={drag?.ids.has(row.node.id) ?? false}
                drop={drop?.row === row.node.id ? drop.mark : undefined}
                actions={actions}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** Says that the layers are not as in the file, and leads back. */
function ChangeNote({ text, tip, onReset }: { text: string; tip: string; onReset: () => void }) {
  return (
    <div className="layers-note">
      <span className="badge badge--accent">{text}</span>
      <button
        className="btn btn--ghost"
        type="button"
        aria-label={`Reset: ${text}`}
        data-tip={tip}
        onClick={onReset}
      >
        Reset
      </button>
    </div>
  );
}

type RowActions = {
  pick: (id: number, event: MouseEvent) => void;
  startDrag: (id: number, event: DragEvent) => void;
  toggle: (id: number) => void;
  toggleVisible: (id: number) => void;
  hover: (id: number) => void;
  openMenu: (id: number, event: MouseEvent) => void;
};
type RowProps = TreeRow & {
  top: number;
  isVisible: boolean;
  isChanged: boolean;
  isSelected: boolean;
  isDragged: boolean;
  drop?: DropMark;
  actions: { current: RowActions };
};

export function warningsOf({ warnings }: PsdNode): string {
  return warnings.map(warningText).join('. ');
}

const Row = memo(function Row(props: RowProps) {
  const { node, depth, isExpanded, isHidden, top, isVisible, isChanged, isSelected } = props;
  const { isDragged, drop } = props;
  const { id, name } = node;
  const hasChildren = Boolean(node.children?.length);
  const actions = () => props.actions.current;
  const classes = ['layer'];
  if (isSelected) classes.push('is-selected');
  if (isHidden) classes.push('is-hidden');
  if (isChanged) classes.push('is-changed');
  if (isDragged) classes.push('is-dragging');
  if (drop) classes.push(`drop-${drop}`);
  return (
    <div
      className={classes.join(' ')}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={isSelected}
      aria-expanded={hasChildren ? isExpanded : undefined}
      aria-label={name}
      data-kind={node.kind}
      data-layer-id={id}
      style={{ top, '--depth': depth } as CSSProperties}
      draggable
      onClick={(event) => actions().pick(id, event)}
      onDragStart={(event) => actions().startDrag(id, event)}
      onContextMenu={(event) => actions().openMenu(id, event)}
      onPointerEnter={() => actions().hover(id)}
    >
      <span
        className={`layer__twisty${hasChildren ? '' : ' is-empty'}`}
        onClick={(event) => {
          event.stopPropagation();
          if (hasChildren) actions().toggle(id);
        }}
      >
        <Icon name="chevron-right" />
      </span>
      {node.clipped && (
        <span className="layer__clip" data-tip="Clipped to the layer below">
          <Icon name="corner-left-down" />
        </span>
      )}
      <span className="layer__icon">
        <Icon name={KIND_ICONS[node.kind]} />
      </span>
      <span className="layer__name">{name}</span>
      {node.locked && (
        <span
          className="layer__lock"
          role="img"
          aria-label="Locked in the file"
          data-tip="Locked in the file, so dragging on the canvas does not move it"
        >
          <Icon name="lock" />
        </span>
      )}
      {node.warnings.length > 0 && (
        <span
          className="layer__warning"
          role="img"
          aria-label={warningsOf(node)}
          data-tip={warningsOf(node)}
        >
          <Icon name="triangle-alert" />
        </span>
      )}
      <span className="layer__actions">
        <button
          className="icon-btn act-eye"
          type="button"
          tabIndex={-1}
          aria-label={`${isVisible ? 'Hide' : 'Show'} ${name}`}
          data-tip={isVisible ? 'Hide' : 'Show'}
          onClick={(event) => {
            event.stopPropagation();
            actions().toggleVisible(id);
          }}
        >
          <Icon name={isVisible ? 'eye' : 'eye-off'} />
        </button>
      </span>
    </div>
  );
});
