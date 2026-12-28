import type { Effect } from '@design-studio/effects';
import { shownFrame } from '@design-studio/psd-render';
import type { PsdNode } from '@design-studio/psd-io';
import { useEffect, useState } from 'react';
import { useSignal } from '../../ui/use-signal.js';
import { LayerPicker } from './LayerPicker.js';
import type { PageEffects } from './page-effects.js';

/** Lies on the picture while somebody chooses the layer that an effect goes above or below. */
export function PickLayer({ page }: { page: PageEffects }) {
  const picking = useSignal(page.picking);
  const effects = useSignal(page.store.effects);
  const effect = effects?.find(({ id }) => id === picking?.id);
  const isGone = picking !== undefined && !effect;
  useEffect(() => {
    if (isGone) page.stopPicking();
  }, [page, isGone]);
  if (!picking || !effect) return null;
  return <Choice key={effect.id} page={page} effect={effect} side={picking.side} />;
}

function Choice({
  page,
  effect,
  side,
}: {
  page: PageEffects;
  effect: Effect;
  side: 'above' | 'below';
}) {
  const [atEffect, setAtEffect] = useState<readonly PsdNode[]>();
  const [showsList, setShowsList] = useState(false);
  const openList = () => {
    setShowsList(true);
    void page.layersAt(effect).then(setAtEffect);
  };
  return (
    <>
      <HoveredName page={page} />
      <div className="viewer-replaced" role="status">
        Click the layer that “{effect.name}” should lie {side}.
        <button className="btn btn--secondary" type="button" onClick={openList}>
          Choose from a list
        </button>
        <button className="btn btn--ghost" type="button" onClick={() => page.stopPicking()}>
          Cancel
        </button>
      </div>
      {showsList && (
        <LayerPicker
          viewer={page.viewer}
          atEffect={atEffect}
          title={side === 'above' ? 'Lay above' : 'Lay below'}
          onClose={() => setShowsList(false)}
          onPick={(id) => page.finishPicking(id)}
        />
      )}
    </>
  );
}

/** Says which layer is outlined under the pointer. */
function HoveredName({ page: { viewer } }: { page: PageEffects }) {
  const id = useSignal(viewer.hovered);
  const { x, y, zoom } = useSignal(viewer.camera);
  const node = id === undefined ? undefined : viewer.node(id);
  const frame = node && (shownFrame(node, viewer.isVisible) ?? node.frame);
  if (!node || !frame) return null;
  const top = Math.max(0, (frame.y - y) * zoom - 24);
  return (
    <div className="overlay">
      <div className="layer-tag" style={{ left: Math.max(0, (frame.x - x) * zoom), top }}>
        {node.name}
      </div>
    </div>
  );
}
