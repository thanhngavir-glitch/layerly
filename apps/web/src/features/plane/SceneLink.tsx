import { useEffect, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import type { EditorSession } from '../../editor/session.js';
import { Icon } from '../../ui/Icon.js';
import { useSignal } from '../../ui/use-signal.js';
import './plane.css';

/**
 * Goes once to the frame that the address names, which is where a short link leads. Says so when
 * the frame is not there any more, until somebody closes that or removes the link.
 */
export function SceneLink({ session }: { session: EditorSession }) {
  const { controller, planeLinks } = session;
  const [asked] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const scene = query.get('scene');
    return scene ? { scene, code: query.get('link') } : undefined;
  });
  const [isMissing, setMissing] = useState(false);
  const [error, setError] = useState<string>();
  const isLoaded = useSignal(session.isLoaded);
  const { isConnected, links } = useSignal(planeLinks.state);
  useSignal(controller.revision);

  useEffect(() => {
    if (!asked || !isLoaded) return;
    // A reload must not jump again.
    window.history.replaceState({}, '', window.location.pathname);
    const page = controller.pageOf(asked.scene);
    if (!page) return setMissing(true);
    controller.setPage(page);
    controller.selection.set([asked.scene]);
    controller.zoomToSelection();
  }, [isLoaded]);

  // Undo, or somebody else, can bring the frame back.
  if (!asked || !isMissing || controller.pageOf(asked.scene)) return null;
  const code = isConnected && links.find((link) => link.code === asked.code)?.code;
  return (
    <div className="plane-notice" role="status">
      <p>This scene was deleted.</p>
      {code && (
        <button
          className="btn btn--secondary btn--md"
          type="button"
          onClick={() =>
            void planeLinks.remove(code).then(
              () => setMissing(false),
              (error) => setError(errorMessage(error)),
            )
          }
        >
          Remove link
        </button>
      )}
      <button
        className="icon-btn"
        type="button"
        aria-label="Close"
        onClick={() => setMissing(false)}
      >
        <Icon name="x" />
      </button>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
