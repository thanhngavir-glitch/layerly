import { useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { copyName } from '../../ui/copy-text.js';
import { openMenuAt } from '../../ui/Menu.js';
import { counted, fileUrl, formatBytes } from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { EmptyState, LoadFailure } from '../psd-library/parts.js';
import { openSyncDialog } from '../psd-sync/dialogs-state.js';
import { loadWaiting, type WaitingFile } from './reviews-api.js';
import { Thumbnail } from './VersionThumbnail.js';

/** Files whose old versions stay until somebody picks one, and the space these take. */
export function WaitingList() {
  const [files, setFiles] = useState<WaitingFile[]>();
  const [failure, setFailure] = useState<string>();
  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    loadWaiting().then(
      (next) => {
        if (mine !== round.current) return;
        setFiles(next);
        setFailure(undefined);
      },
      (error) => mine === round.current && setFailure(errorMessage(error)),
    );
  };
  useLiveReload(load, 'waiting');

  if (failure && !files) return <LoadFailure text={failure} onRetry={load} />;
  if (!files) return <div className="fb-empty">Loading files…</div>;
  if (files.length === 0)
    return (
      <EmptyState icon="check">
        <div>No file has old versions that wait for a pick.</div>
      </EmptyState>
    );
  const total = files.reduce((sum, { bytes }) => sum + bytes, 0);
  return (
    <>
      <p className="review-total">
        Old versions take {formatBytes(total)} in {counted(files.length, 'file')}. Pick the version
        that counts, and the others are deleted after a few days.
      </p>
      <ul className="review-feed" aria-label="Files that wait for a pick">
        {files.map(({ psd, folder, versions, bytes }) => (
          <li key={psd.id}>
            <button
              className="review-row"
              type="button"
              onClick={() => openSyncDialog({ kind: 'versions', psdId: psd.id })}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenuAt(event.clientX, event.clientY, [
                  { label: 'Copy name', run: () => copyName(psd.name) },
                ]);
              }}
            >
              <Thumbnail url={psd.status === 'ready' ? fileUrl(psd, 'thumbnail') : undefined} />
              <span className="review-row__text">
                <span className="review-row__name">
                  <b>{psd.name}</b>
                </span>
                <span>{folder}</span>
              </span>
              <span className="review-row__size">
                {counted(versions, 'old version')} · {formatBytes(bytes)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
