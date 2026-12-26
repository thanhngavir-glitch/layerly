import { useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { navigate } from '../../app/router.js';
import { timeAgo } from '../../files/relative-time.js';
import { Dialog } from '../../ui/Dialog.js';
import { showToast } from '../../ui/Toast.js';
import {
  commentsPath,
  download,
  formatBytes,
  openFile,
  reviewPath,
  type PsdFile,
} from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { CommentCount } from '../psd-review/CommentCount.js';
import { closeSyncDialog } from './dialogs-state.js';
import { PickButtons } from './PickVersion.js';
import { listVersions, restoreVersion, versionUrl, type Version } from './sync-api.js';
import { PickNote, VersionBadges } from './VersionBadges.js';

export function sourceOf({ source, restoredFrom }: Version): string {
  if (source === 'restore') return `Version ${restoredFrom} again`;
  if (source === 'design') return 'Saved from the web design';
  return source === 'computer' ? 'Saved in Photoshop' : 'Uploaded';
}

/** One version as a picture, with what it is above it. */
export function VersionPicture({
  psdId,
  version,
  title,
}: {
  psdId: string;
  version: Version;
  title: string;
}) {
  const [failed, setFailed] = useState<string>();
  return (
    <figure className="version-picture">
      <figcaption>
        <b>{title}</b>
        <span>
          {version.author?.name ?? 'Somebody'} · {timeAgo(version.createdAt)}
        </span>
      </figcaption>
      {failed === version.id ? (
        <div className="version-picture__none">No preview</div>
      ) : (
        <img
          key={version.id}
          src={versionUrl(psdId, version, 'preview')}
          alt={`${title}, version ${version.number}`}
          onError={() => setFailed(version.id)}
        />
      )}
    </figure>
  );
}

/** Every version of a file: who made it and when, how it looks, and how to get it back. */
export function VersionsDialog({ psdId }: { psdId: string }) {
  const [psd, setPsd] = useState<PsdFile>();
  const [versions, setVersions] = useState<Version[]>();
  const [failure, setFailure] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [isRestoring, setRestoring] = useState(false);
  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    Promise.all([openFile(psdId), listVersions(psdId)]).then(
      ([file, all]) => {
        if (mine !== round.current) return;
        setPsd(file);
        setVersions(all);
        setFailure(undefined);
      },
      (error) => mine === round.current && setFailure(errorMessage(error)),
    );
  };
  useLiveReload(load, psdId, psd?.projectId);

  const current = versions?.find(({ isCurrent }) => isCurrent);
  const selected =
    versions?.find(({ id }) => id === selectedId) ??
    versions?.find(({ isCurrent }) => !isCurrent) ??
    current;
  const restore = async (version: Version) => {
    setRestoring(true);
    try {
      await restoreVersion(psdId, version.id, psd!.hash);
      showToast(`Version ${version.number} is the newest one again`);
      setSelectedId(undefined);
    } catch (error) {
      showToast(errorMessage(error));
    } finally {
      setRestoring(false);
      load();
    }
  };
  return (
    <Dialog
      title={psd ? `Versions of ${psd.name}` : 'Versions'}
      onClose={closeSyncDialog}
      isWide
      footer={
        selected &&
        versions &&
        psd && (
          <>
            <button
              className="btn btn--secondary btn--md"
              type="button"
              onClick={() => {
                closeSyncDialog();
                navigate(selected.isCurrent ? commentsPath(psdId) : reviewPath(psdId, selected.id));
              }}
            >
              Comments on version {selected.number}
            </button>
            <button
              className="btn btn--secondary btn--md"
              type="button"
              onClick={() => download(versionUrl(psdId, selected, 'original'))}
            >
              Download version {selected.number}
            </button>
            <PickButtons
              key={selected.id}
              psdId={psdId}
              version={selected}
              versions={versions}
              onChanged={(pickedId) => {
                setSelectedId(pickedId ?? selected.id);
                load();
              }}
            />
            {psd.role === 'editor' && !selected.isCurrent && (
              <button
                className="btn btn--primary btn--md"
                type="button"
                disabled={isRestoring}
                onClick={() => void restore(selected)}
              >
                Restore version {selected.number}
              </button>
            )}
          </>
        )
      }
    >
      {failure && !versions && <p role="alert">{failure}</p>}
      {!versions && !failure && <p>Loading versions…</p>}
      {versions && selected && current && (
        <div className="versions">
          <ul className="versions__list" aria-label="Versions">
            {versions.map((version) => (
              <li key={version.id}>
                <button
                  className="versions__item"
                  type="button"
                  aria-pressed={version.id === selected.id}
                  onClick={() => setSelectedId(version.id)}
                >
                  <span>
                    <b>Version {version.number}</b>
                    <VersionBadges version={version} />
                  </span>
                  <small>
                    {version.author?.name ?? 'Somebody'} · {timeAgo(version.createdAt)}
                  </small>
                  <small>
                    {sourceOf(version)} · {formatBytes(version.size)}
                  </small>
                  <PickNote version={version} />
                  <CommentCount open={version.openComments} resolved={version.resolvedComments} />
                </button>
              </li>
            ))}
          </ul>
          <div className="versions__pictures">
            {!selected.isCurrent && (
              <VersionPicture
                psdId={psdId}
                version={selected}
                title={`Version ${selected.number}`}
              />
            )}
            <VersionPicture psdId={psdId} version={current} title="Newest version" />
          </div>
        </div>
      )}
    </Dialog>
  );
}
