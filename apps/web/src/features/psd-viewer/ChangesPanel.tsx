import type { PsdChange, PsdPicture, Rect } from '@design-studio/psd-io';
import { useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { Icon } from '../../ui/Icon.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import {
  ChangeLine,
  ReplacedNote,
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
/** Kinds with another picture than before. */
const HAS_PICTURES = ['text', 'picture', 'added', 'removed', 'look'];

/** Everything that is new for a task, and what the person who does it needs from here. */
export function ChangesPanel({
  file,
  viewer,
  links,
  code,
  comparison,
  error,
  chosen,
  onChoose,
  onClose,
}: {
  file: PsdFile;
  /** Missing until the layers are there. */
  viewer?: PsdViewer;
  links: PlaneLinks;
  code: string;
  comparison?: Comparison;
  error?: string;
  chosen?: number;
  onChoose: (index: number) => void;
  onClose: () => void;
}) {
  const link = useSignal(links.state).links.find((each) => each.code === code);
  const used = link && versionInUse(link);
  const [isSaving, setSaving] = useState(false);
  const [isReplacing, setReplacing] = useState(false);
  const isShown = comparison?.toHash === file.hash;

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
    await savePictures(viewer!, file, comparison!.pictures);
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
        <h2 className="changes__title">Changes{link && ` for ${link.key}`}</h2>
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
        {comparison && isShown && (
          <>
            <p className="ps__hint">{summaryOf(comparison)}</p>
            <div className="changes__actions">
              {viewer && comparison.pictures.length > 0 && (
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
            <ul className="changes__list" aria-label="Changes">
              {comparison.changes.map((change, index) => (
                <li key={index}>
                  <button
                    type="button"
                    aria-current={index === chosen}
                    onClick={() => choose(change, index)}
                  >
                    <ChangeLine change={change} />
                  </button>
                  {index === chosen && HAS_PICTURES.includes(change.kind) && (
                    <BeforeAndAfter file={file} change={change} fromHash={comparison.fromHash} />
                  )}
                </li>
              ))}
            </ul>
            {comparison.more > 0 && (
              <p className="ps__hint">{`And ${comparison.more} more that are not listed.`}</p>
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

function BeforeAndAfter({
  file,
  change: { kind, before, after },
  fromHash,
}: {
  file: PsdFile;
  change: PsdChange;
  fromHash: string | null;
}) {
  if (!before && !after) return null;
  const urlOf = ({ hash }: PsdPicture, of: string) =>
    `/api/psds/${file.id}/pictures/${hash}?v=${hash}&of=${of}`;
  return (
    <div className="changes__pictures">
      {kind !== 'added' && (
        <Side name="Before" url={before && fromHash ? urlOf(before, fromHash) : undefined} />
      )}
      {after && <Side name="After" url={urlOf(after, file.hash)} />}
    </div>
  );
}

function Side({ name, url }: { name: string; url?: string }) {
  const [isGone, setGone] = useState(false);
  return (
    <figure>
      {url && !isGone ? (
        <img src={url} alt={name} draggable={false} onError={() => setGone(true)} />
      ) : (
        <span>Not stored any more</span>
      )}
      <figcaption>{name}</figcaption>
    </figure>
  );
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
