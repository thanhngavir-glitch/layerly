import type { EditorSession } from '../../editor/session.js';
import { useSignal } from '../../ui/use-signal.js';
import { isWebAddress } from './PlaneSection.js';
import './plane.css';

/** The keys of the tasks above the frames of the page that is open. */
export function PlaneLabels({ session }: { session: EditorSession }) {
  const { controller, planeLinks } = session;
  const { isConnected, links } = useSignal(planeLinks.state);
  useSignal(controller.camera);
  useSignal(controller.revision);
  if (!isConnected) return null;
  const confirmed = links.filter((link) => link.isConfirmed && link.nodeId !== null);
  const frames = [...new Set(confirmed.map((link) => link.nodeId!))];
  return (
    <div className="overlay" role="group" aria-label="Plane tasks">
      {frames.map((id) => {
        const node = controller.pageOf(id) === controller.pageId && controller.scene.getNode(id);
        if (!node || !node.visible) return null;
        const { x, y, width } = node.bounds;
        const corner = controller.camera.worldToScreen({ x: x + width, y });
        return (
          <span className="plane-labels" key={id} style={{ left: corner.x, top: corner.y }}>
            {confirmed
              .filter((link) => link.nodeId === id && isWebAddress(link.url))
              .map(({ code, key, url }) => (
                <a key={code} href={url!} target="_blank" rel="noopener noreferrer">
                  {key}
                </a>
              ))}
          </span>
        );
      })}
    </div>
  );
}
