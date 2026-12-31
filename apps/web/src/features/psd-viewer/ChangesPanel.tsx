import type { PsdChange, Rect } from '@design-studio/psd-io';
import { useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { Icon } from '../../ui/Icon.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import {
  ChangeLine,
  ChangePictures,
  HAS_PICTURES,
  ReplacedNote,
  unsentCount,
  versionInUse,
  type Comparison,
  type PlaneLinks,
} from '../plane/index.js';
import type { PsdFile } from '../psd-library/library.js';
import { savePictures } from './node-picture.js';
import type { PsdViewer } from './viewer.js';

/** Enough around a layer to see where it is. */
const MARGIN = 120;
const LARGEST_ZOOM = 2;

/** Everything that is new for a task, and what the person who does it needs from here. */
export function ChangesPanel({
  file,
  viewer,
  links,
  code,
  comparison,
  listed,
  error,
  chosen,
  onChoose,
  onToggleAll,
  onClose,
}: {
  file: PsdFile;
  /** Missing until the layers are there. */
  viewer?: PsdViewer;
  links: PlaneLinks;
  code: string;
  comparison?: Comparison;
  /** The same with only what was sent, unless everything is shown. */
  listed?: Comparison;
  error?: string;
  chosen?: number;
  onChoose: (index: number) => void;
  /** Shows what was not sent as well, or hides it again. */
  onToggleAll: () => void;
  onClose: () => void;
}) {
  const link = useSignal(links.state).links.find((each) => each.code === code);
  const used = link && versionInUse(link);
  const [isSaving, setSaving] = useState(false);
  const [isReplacing, setReplacing] = useState(false);
  const isShown = comparison?.toHash === file.hash;
  const unsent = comparison ? unsentCount(comparison) : 0;

  const choose = (change: PsdChange, index: number) => {
    onChoose(index);
    if (!viewer) return;
    const { nodeId, frame } = change;
    if (nodeId === undefined) viewer.clear();
    else {
      viewer.select([nodeId]);
      viewer.reveal(nodeId);
    }
    if (frame && frame.width > 0) viewer.zoomToFrame(frame, MARGIN, LARGEST_ZOOM);
  };
  const save = async () => {
    setSaving(true);
    await savePictures(viewer!, file, listed!.pictures);
    setSaving(false);
  };
  const replace = async () => {
    setReplacing(true);
    await links
      .replace(code, file.version)
      .catch((error: unknown) => showToast(errorMessage(error)));
    setReplacing(false);
  };
  return (
    <>
      <div className="rp__tabs">
        <h2 className="changes__title">
          Changes{link && ` for ${link.work?.task.key ?? link.key}`}
        </h2>
        <button
          className="icon-btn"
          type="button"
          aria-label="Close changes"
          data-tip="Close"
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="rp__body">
        {error && (
          <p className="ps__hint ps__hint--warning" role="alert">
            {error}
          </p>
        )}
        {!comparison && !error && <p className="ps__hint">Comparing the versions…</p>}
        {comparison && !isShown && (
          <p className="ps__hint">There is a newer version. Show it to see what changed.</p>
        )}
        {comparison && listed && isShown && (
          <>
            <p className="ps__hint">{summaryOf(comparison)}</p>
            <div className="changes__actions">
              {viewer && listed.pictures.length > 0 && (
                <button
                  className="btn btn--secondary btn--md"
                  type="button"
                  disabled={isSaving}
                  onClick={() => void save()}
                >
                  {isSaving ? 'Downloading…' : 'Download changed pictures'}
                </button>
              )}
              {used !== undefined && used < file.version && (
                <button
                  className="btn btn--primary btn--md"
                  type="button"
                  disabled={isReplacing}
                  data-tip={`Say that version ${file.version} is in place now`}
                  onClick={() => void replace()}
                >
                  Replaced
                </button>
              )}
            </div>
            {link?.work?.replaced && used! >= file.version && (
              <p className="ps__hint" role="status">
                <ReplacedNote {...link.work.replaced} />
              </p>
            )}
            {unsent > 0 && (
              <div className="changes__unsent">
                <p className="ps__hint">
                  {unsent === 1
                    ? '1 other change was not sent'
                    : `${unsent} other changes were not sent`}
                </p>
                <button className="btn btn--secondary" type="button" onClick={onToggleAll}>
                  {listed === comparison ? 'Hide' : 'Show all'}
                </button>
              </div>
            )}
            <ul className="changes__list" aria-label="Changes">
              {listed.changes.map((change, index) => (
                <li key={index}>
                  <button
                    type="button"
                    aria-current={index === chosen}
                    onClick={() => choose(change, index)}
                  >
                    <ChangeLine change={change} />
                  </button>
                  {index === chosen && HAS_PICTURES.includes(change.kind) && (
                    <ChangePictures file={file} change={change} fromHash={comparison.fromHash} />
                  )}
                </li>
              ))}
            </ul>
            {listed.more > 0 && (
              <p className="ps__hint">{`And ${listed.more} more that are not listed.`}</p>
            )}
          </>
        )}
      </div>
    </>
  );
}

function summaryOf({ fromVersion, toVersion, isKnown, changes }: Comparison): string {
  if (fromVersion === toVersion) return `Version ${toVersion} is in place. Nothing is left to do.`;
  const versions = `Version ${fromVersion} → ${toVersion}`;
  if (!isKnown) return `${versions}. They cannot be compared any more.`;
  return changes.length === 0 ? `${versions}. No visible changes.` : versions;
}

/** Boxes around everything that changed. What cannot be seen only has one while it is chosen. */
export function ChangesOverlay({
  viewer,
  changes,
  chosen,
}: {
  viewer: PsdViewer;
  changes: readonly PsdChange[];
  chosen?: number;
}) {
  const { x, y, zoom } = useSignal(viewer.camera);
  useSignal(viewer.arrangement.changes);
  const isSeen = (id: number) => {
    const node = viewer.node(id);
    return node !== undefined && [node, ...viewer.parentsOf(id)].every(viewer.isVisible);
  };
  const onScreen = (rect: Rect) => ({
    x: (rect.x - x) * zoom,
    y: (rect.y - y) * zoom,
    width: rect.width * zoom,
    height: rect.height * zoom,
  });
  return (
    <svg className="overlay viewer-overlay" role="group" aria-label="Marked changes">
      {changes.map(({ kind, frame, nodeId }, index) => {
        const isShown = index === chosen || (nodeId !== undefined && isSeen(nodeId));
        if (!frame || frame.width === 0 || !isShown) return null;
        const className = `change-box is-${kind}${index === chosen ? ' is-chosen' : ''}`;
        return <rect key={index} className={className} rx={2} {...onScreen(frame)} />;
      })}
    </svg>
  );
}
