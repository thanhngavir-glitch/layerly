import { isMac } from '@design-studio/editor-engine';
import { loadCanvasKit } from '@design-studio/renderer-canvaskit';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../ui/Dialog.js';
import {
  addSetting,
  ExportSettings,
  type ExportFormat,
  type ExportSetting,
} from '../../ui/export-settings/index.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import { counted, formatBytes } from '../psd-library/library.js';
import type { PictureLink } from './drag-out.js';
import { MIME_TYPES, writableFormats } from './encode.js';
import { runExport } from './export-job.js';
import {
  baseName,
  estimateBytes,
  planExport,
  targetsOf,
  type ExportTarget,
  type PlannedTarget,
} from './export-plan.js';
import { LayerPicture } from './LayerPicture.js';
import { saveBlob, saveBytes } from './node-picture.js';
import type { PsdViewer } from './viewer.js';
import { ZipWriter } from './zip.js';

/** The browser holds the whole archive until it is saved. */
const LARGE_BYTES = 500_000_000;

type Options = { trims: boolean; keepsFolders: boolean };
type Progress = { done: number; total: number };

export function ExportPanel({
  viewer,
  fileName,
  linkOf,
  onDownload,
}: {
  viewer: PsdViewer;
  fileName: string;
  linkOf: (id: number) => PictureLink | undefined;
  /** Saves the trimmed PNG of one layer or group. */
  onDownload: (id: number) => void;
}) {
  const { ids } = useSignal(viewer.selection);
  const area = useSignal(viewer.area);
  const [settings, setSettings] = useState<ExportSetting[]>(() => addSetting([]));
  const [options, setOptions] = useState<Options>({ trims: true, keepsFolders: false });
  const [formats, setFormats] = useState<ExportFormat[]>(['png', 'jpg']);
  const [progress, setProgress] = useState<Progress>();
  const [large, setLarge] = useState<{ plan: PlannedTarget[]; bytes: number }>();
  const abort = useRef<AbortController>(undefined);
  useEffect(() => {
    let isActive = true;
    void writableFormats().then((all) => isActive && setFormats(all));
    return () => {
      isActive = false;
      abort.current?.abort();
    };
  }, []);

  const nodes = useSignal(viewer.arrangement.nodes);
  const targets = useMemo<ExportTarget[]>(() => {
    if (area) return [{ kind: 'area', area }];
    if (ids.size > 0) return targetsOf(nodes, ids);
    return [{ kind: 'canvas', area: viewer.bounds }];
  }, [viewer, nodes, area, ids]);
  const [first] = targets;
  let label = first?.kind === 'canvas' ? 'whole canvas' : 'area';
  if (first?.kind === 'node') label = first.node.name;
  if (targets.length > 1) label = counted(targets.length, 'layer');
  const only = targets.length === 1 && first?.kind === 'node' ? first.node : undefined;

  const run = async (plan: PlannedTarget[]) => {
    setLarge(undefined);
    const stop = new AbortController();
    abort.current = stop;
    const { signal } = stop;
    const total = plan.reduce((sum, { files }) => sum + files.length, 0);
    setProgress({ done: 0, total });
    try {
      const ck = await loadCanvasKit();
      const zip = total > 1 ? new ZipWriter() : undefined;
      let single: { path: string; bytes: Uint8Array } | undefined;
      let count = 0;
      // What is switched on when the export starts counts, even when it changes in between.
      const changes = viewer.arrangement.changes.value;
      const empty = await runExport(ck, {
        plan,
        nodes,
        isVisible: (node) => changes.get(node.id) ?? node.visible,
        trims: options.trims,
        readPicture: (picture) => viewer.pictures.read(picture, signal),
        save: (path, bytes) => {
          count += 1;
          if (zip) zip.add(path, bytes);
          else single = { path, bytes };
        },
        onProgress: (done) => setProgress({ done, total }),
        signal,
      });
      if (single) {
        const { path, bytes } = single;
        const type = MIME_TYPES[plan[0]!.files[0]!.setting.format];
        saveBytes(bytes, type, path.split('/').at(-1)!);
      } else if (zip && count > 0) saveBlob(zip.finish(), `${baseName(fileName)}.zip`);
      const skipped =
        empty.length > 0 ? `${counted(empty.length, 'layer')} with nothing to see` : '';
      if (count === 0) showToast('There is nothing to see in what is selected');
      else if (skipped) showToast(`${counted(count, 'file')} exported, without ${skipped}`);
      else showToast(`${counted(count, 'file')} exported`);
    } catch (error) {
      if (signal.aborted) showToast('Export cancelled');
      else showToast(`The export failed. ${error instanceof Error ? error.message : ''}`.trim());
    } finally {
      if (abort.current === stop) {
        abort.current = undefined;
        setProgress(undefined);
      }
    }
  };
  const start = () => {
    if (targets.length === 0 || settings.length === 0 || progress) return;
    const plan = planExport(targets, settings, { fileName, keepsFolders: options.keepsFolders });
    const bytes = estimateBytes(plan, nodes, viewer.bounds, viewer.isVisible);
    if (bytes > LARGE_BYTES) setLarge({ plan, bytes });
    else void run(plan);
  };
  // The shortcut always starts what is selected now.
  const latest = useRef(start);
  latest.current = start;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isExport = event.shiftKey && (event.metaKey || event.ctrlKey);
      if (!isExport || event.key.toLowerCase() !== 'e' || event.defaultPrevented) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isEnlarged = settings.some(({ scale }) => scale > 1);
  const toggle = (key: keyof Options, text: string, isDisabled = false) => (
    <label className="check export-option">
      <input
        type="checkbox"
        checked={options[key] && !isDisabled}
        disabled={isDisabled}
        onChange={(event) => setOptions({ ...options, [key]: event.target.checked })}
      />
      {text}
    </label>
  );
  return (
    <ExportSettings settings={settings} onChange={setSettings} formats={formats}>
      <div className="export-options">
        {toggle('trims', 'Trim transparent pixels', first?.kind !== 'node')}
        {toggle('keepsFolders', 'Use groups as folders', first?.kind !== 'node')}
      </div>
      {isEnlarged && (
        <p className="ps__hint" data-testid="scale-note">
          2x and 3x are enlarged from the 1x pixels in the file. They do not add detail.
        </p>
      )}
      {progress ? (
        <div className="export-progress">
          <div
            className="progress"
            role="progressbar"
            aria-label="Export"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
          >
            <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
          <span>
            {progress.done} of {progress.total}
          </span>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() => abort.current?.abort()}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button className="btn btn--secondary panel-btn" type="button" onClick={start}>
          Export {label}
        </button>
      )}
      {first?.kind === 'canvas' && (
        <p className="ps__hint">
          Select layers or groups to export them on their own. Hold {isMac() ? '⌘' : 'Ctrl'} and
          drag over the canvas to select an area.
        </p>
      )}
      {only && (
        <LayerPicture viewer={viewer} node={only} link={linkOf(only.id)} onDownload={onDownload} />
      )}
      {large && (
        <Dialog
          title="This is a large export"
          onClose={() => setLarge(undefined)}
          footer={
            <>
              <button
                className="btn btn--secondary btn--md"
                type="button"
                onClick={() => setLarge(undefined)}
              >
                Cancel
              </button>
              <button
                className="btn btn--primary btn--md"
                type="button"
                onClick={() => void run(large.plan)}
              >
                Export anyway
              </button>
            </>
          }
        >
          The files may take about {formatBytes(large.bytes)} together, and the browser has to keep
          all of it in memory. If it runs out, export fewer layers or sizes at a time.
        </Dialog>
      )}
    </ExportSettings>
  );
}
