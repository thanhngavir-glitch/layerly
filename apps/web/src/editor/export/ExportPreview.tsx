import { useEffect, useState } from 'react';
import { useSignal } from '../../ui/use-signal.js';
import type { EditorSession } from '../session.js';

const DELAY_MS = 150;

/** A small picture of a layer the way it will be in a file. It follows changes. */
export function ExportPreview({
  session,
  nodeId,
  size,
  isOpaque = false,
}: {
  session: EditorSession;
  nodeId: string;
  /** The longest side in CSS pixels. */
  size: number;
  /** Shows the white background of a JPG. */
  isOpaque?: boolean;
}) {
  const { controller } = session;
  const revision = useSignal(controller.revision);
  const [url, setUrl] = useState<string>();
  const [isMissing, setMissing] = useState(false);

  useEffect(() => {
    let isActive = true;
    const draw = async () => {
      const { renderer } = session;
      const cutOut = controller.scene.cutOut([nodeId]);
      setMissing(!cutOut);
      if (!cutOut || !renderer) return setUrl(undefined);
      await renderer.prepare(cutOut.nodes);
      if (!isActive || session.renderer !== renderer) return;
      const { width, height } = cutOut.area;
      const scale = Math.min(4, (size * window.devicePixelRatio) / Math.max(width, height, 1));
      const png = renderer.drawImage({ ...cutOut, scale, opaque: isOpaque });
      setUrl(URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' })));
    };
    const timer = setTimeout(() => void draw().catch(() => isActive && setMissing(true)), DELAY_MS);
    return () => {
      isActive = false;
      clearTimeout(timer);
    };
  }, [session, nodeId, size, isOpaque, revision]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  return (
    <div className="export-preview" style={{ minHeight: Math.min(size, 40) }}>
      {isMissing ? <span>Hidden</span> : url && <img src={url} alt="Preview" style={{ maxWidth: size, maxHeight: size }} />}
    </div>
  );
}
