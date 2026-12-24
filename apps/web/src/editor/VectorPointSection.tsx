import type { EditorController, VectorEditing } from '@design-studio/editor-engine';
import type { Mirroring, NetworkVertex } from '@design-studio/geometry';
import { Icon } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { NumberField } from '../ui/NumberField.js';
import { useSignal } from '../ui/use-signal.js';

const MIRRORING: [Mirroring, string][] = [
  ['NONE', 'No mirroring'],
  ['ANGLE', 'Mirror angle'],
  ['ANGLE_AND_LENGTH', 'Mirror angle and length'],
];

/** The place and the look of the selected points. */
export function VectorPointSection({
  controller,
  editing,
  mac,
}: {
  controller: EditorController;
  mac: boolean;
  editing: VectorEditing;
}) {
  useSignal(editing.points);
  const points = editing.selectedPoints();
  const isEmpty = points.length === 0;
  const common = (read: (point: NetworkVertex) => number) =>
    points.every((point) => read(point) === read(points[0]!)) && !isEmpty
      ? read(points[0]!)
      : undefined;
  const mirroring = editing.mirroring();
  const name = MIRRORING.find(([value]) => value === mirroring)?.[1] ?? (isEmpty ? '' : 'Mixed');
  const scrub = {
    disabled: isEmpty,
    onScrubStart: () => controller.commands.beginGesture(),
    onScrubEnd: () => controller.commands.endGesture(),
  };
  return (
    <section className="ps" aria-label="Vector point">
      <div className="ps__head">
        <span className="ps__title">Vector point</span>
        {!isEmpty && (
          <span className="badge badge--accent">
            {points.length} {points.length === 1 ? 'point' : 'points'}
          </span>
        )}
      </div>
      <div className="ps__row">
        <NumberField
          label="Point X"
          lead="X"
          value={common(({ x }) => x)}
          onCommit={(x) => editing.setPosition({ x })}
          {...scrub}
        />
        <NumberField
          label="Point Y"
          lead="Y"
          value={common(({ y }) => y)}
          onCommit={(y) => editing.setPosition({ y })}
          {...scrub}
        />
        <span />
      </div>
      <div className="ps__row">
        <NumberField
          label="Point corner radius"
          lead={<Icon name="square-round-corner" />}
          min={0}
          value={common(({ cornerRadius }) => cornerRadius ?? 0)}
          onCommit={(radius) => editing.setCornerRadius(radius)}
          {...scrub}
        />
        <span />
        <span />
      </div>
      <div className="ps__label">Mirroring</div>
      <div className="ps__row ps__row--full">
        <button
          className="select"
          type="button"
          aria-label={`Mirroring: ${name || 'no point selected'}`}
          aria-haspopup="menu"
          aria-expanded="false"
          disabled={isEmpty}
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              MIRRORING.map(([value, label]) => ({
                label,
                checked: value === mirroring,
                run: () => editing.setMirroring(value),
              })),
            )
          }
        >
          <span>{name || 'No point selected'}</span>
          <Icon name="chevron-down" />
        </button>
      </div>
      <p className="ps__hint">
        Double-click a segment to add a point. Hold {mac ? '⌘' : 'Ctrl'} to bend. Enter or Esc to finish.
      </p>
    </section>
  );
}
