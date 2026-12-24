import { formatKeys, VECTOR_TOOLS, type VectorEditing, type VectorTool } from '@design-studio/editor-engine';
import { Icon, type IconName } from '../ui/Icon.js';
import { useSignal } from '../ui/use-signal.js';
import type { EditorSession } from './session.js';

const ICONS: Record<VectorTool, IconName> = {
  move: 'mouse-pointer-2',
  lasso: 'lasso',
  pen: 'pen-tool',
  pencil: 'pencil',
  bend: 'spline',
  paint: 'paint-bucket',
};

/** Takes the place of the main toolbar while the points of a layer are being changed. */
export function VectorToolbar({
  session,
  editing,
}: {
  session: EditorSession;
  editing: VectorEditing;
}) {
  const active = useSignal(editing.tool);
  return (
    <div className="toolbar toolbar--vector" role="toolbar" aria-label="Vector edit tools">
      <span className="toolbar__label">Edit vector</span>
      {VECTOR_TOOLS.map(({ id, label, shortcut }) => (
        <button
          key={id}
          className="tool"
          type="button"
          aria-pressed={active === id}
          aria-label={label}
          data-tip={id === 'bend' ? 'Bend (hold)' : label}
          data-keys={id === 'bend' && !session.mac ? 'Ctrl' : formatKeys(shortcut, session.mac)}
          data-tip-place="top-center"
          onClick={() => {
            editing.choose(id);
            session.focusCanvas();
          }}
        >
          <Icon name={ICONS[id]} />
        </button>
      ))}
      <span className="toolbar__sep" />
      <button
        className="btn btn--primary btn--md"
        type="button"
        onClick={() => {
          editing.finish();
          session.focusCanvas();
        }}
      >
        Done
      </button>
    </div>
  );
}
