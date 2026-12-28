import type { Effect, EffectKind } from '@design-studio/effects';
import type { CSSProperties, DragEvent, MouseEvent } from 'react';
import { Icon, type IconName } from '../../ui/Icon.js';
import type { DropMark } from '../psd-viewer/tree-drop.js';
import type { EffectRow } from '../psd-viewer/tree-rows.js';
import './effects.css';

export const EFFECT_ICONS: Record<EffectKind, IconName> = {
  ...{ picture: 'film', sequence: 'images', spine: 'bone', file: 'file' },
};
export const LOST_LAYER =
  'Its layer is not in this version of the file, so it lies on top of everything';

/** An effect between the layers. It looks different, because it is not a part of the PSD. */
export function EffectTreeRow({
  row: { placed, depth, isHidden },
  top,
  isSelected,
  isDragged,
  drop,
  mayEdit,
  onPick,
  onToggle,
  onMenu,
  onDragStart,
}: {
  row: EffectRow;
  top: number;
  isSelected: boolean;
  isDragged: boolean;
  drop?: DropMark;
  mayEdit: boolean;
  onPick: (effect: Effect) => void;
  onToggle: (effect: Effect) => void;
  onMenu: (effect: Effect, event: MouseEvent) => void;
  onDragStart: (effect: Effect, event: DragEvent) => void;
}) {
  const { effect, isLost } = placed;
  const { id, name, kind, look } = effect;
  const classes = ['layer', 'layer--effect'];
  if (isSelected) classes.push('is-selected');
  if (isHidden) classes.push('is-hidden');
  if (isDragged) classes.push('is-dragging');
  if (drop) classes.push(`drop-${drop}`);
  const eye = `${look.isHidden ? 'Show' : 'Hide'} ${name}`;
  return (
    <div
      className={classes.join(' ')}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={isSelected}
      aria-label={`${name}, effect`}
      data-effect-id={id}
      data-tip={mayEdit ? undefined : 'Your role can see effects, but not move them'}
      style={{ top, '--depth': depth } as CSSProperties}
      draggable={mayEdit}
      onClick={() => onPick(effect)}
      onDragStart={(event) => onDragStart(effect, event)}
      onContextMenu={(event) => onMenu(effect, event)}
    >
      <span className="layer__twisty is-empty" />
      <span className="layer__icon">
        <Icon name={EFFECT_ICONS[kind]} />
      </span>
      <span className="layer__name">{name}</span>
      {isLost && (
        <span className="layer__warning" role="img" aria-label={LOST_LAYER} data-tip={LOST_LAYER}>
          <Icon name="triangle-alert" />
        </span>
      )}
      {mayEdit && (
        <span className="layer__actions">
          <button
            className="icon-btn act-eye"
            type="button"
            tabIndex={-1}
            aria-label={eye}
            data-tip={look.isHidden ? 'Show' : 'Hide'}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(effect);
            }}
          >
            <Icon name={look.isHidden ? 'eye-off' : 'eye'} />
          </button>
        </span>
      )}
      <span className="layer__fx" aria-hidden="true">
        FX
      </span>
    </div>
  );
}
