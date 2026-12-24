import { useState } from 'react';
import { Dialog } from '../../ui/Dialog.js';
import { useSignal } from '../../ui/use-signal.js';
import type { EditorSession } from '../session.js';
import { isScaled, jobsFor, layersToExport, runExport, type ExportJob } from './export-jobs.js';
import { fileName } from './export-layers.js';
import { ExportPreview } from './ExportPreview.js';

const PREVIEW_SIZE = 48;

/** Lists every file that is about to be written, so that some can be left out. */
export function ExportDialog({ session, onClose }: { session: EditorSession; onClose: () => void }) {
  const { controller } = session;
  const isBusy = useSignal(session.exporting);
  const [jobs] = useState(() => jobsFor(controller, layersToExport(controller)));
  const [skipped, setSkipped] = useState<ReadonlySet<ExportJob>>(new Set());
  const wanted = jobs.filter((job) => !skipped.has(job));
  const toggle = (job: ExportJob) => {
    const next = new Set(skipped);
    if (!next.delete(job)) next.add(job);
    setSkipped(next);
  };
  const count = `${wanted.length} ${wanted.length === 1 ? 'file' : 'files'}`;
  return (
    <Dialog
      title="Export"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary btn--md"
            type="button"
            disabled={isBusy || wanted.length === 0}
            onClick={() => void runExport(session, wanted).then((isDone) => isDone && onClose())}
          >
            {isBusy ? 'Exporting…' : `Export ${count}`}
          </button>
        </>
      }
    >
      {jobs.length === 0 && (
        <p className="dlg-hint">Select a layer, or add an export setting to one in the right panel.</p>
      )}
      <ul className="export-list">
        {jobs.map((job, index) => {
          const { nodeId, setting } = job;
          const node = controller.scene.getNode(nodeId);
          if (!node) return null;
          return (
            <li key={index}>
              <label className="check">
                <input type="checkbox" checked={!skipped.has(job)} onChange={() => toggle(job)} />
                <ExportPreview
                  session={session}
                  nodeId={nodeId}
                  size={PREVIEW_SIZE}
                  isOpaque={setting.format === 'JPG'}
                />
                <span className="export-list__name">{fileName(node.name, setting.suffix, setting.format)}</span>
                <span className="export-list__kind">
                  {isScaled(setting) ? `${setting.format} · ${setting.scale}x` : setting.format}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {wanted.some(({ setting }) => !isScaled(setting)) && (
        <p className="dlg-hint">
          Text keeps its look in SVG as outlines and stays text in PDF. Emoji become pictures in both.
        </p>
      )}
    </Dialog>
  );
}
