import { useEffect, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { useMay } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { timeAgo } from '../../files/relative-time.js';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { openMenuAt } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { counted, viewerPath } from '../psd-library/library.js';
import { REOPEN, type Description } from './describe-link.js';
import { closeSyncDialog, openSyncDialog } from './dialogs-state.js';
import type { Link, LinkedBefore } from './link.js';
import { linkedBefore } from './sync-api.js';
import { pickFolder, type Sync } from './sync.js';
import { useLinkedFolders, useLinks, type LinkView } from './use-sync.js';

const JUST_NOW_MS = 60 * 60_000;
const ACTIONS: Record<NonNullable<Description['action']>, string> = {
  allow: 'Allow access',
  update: 'Update',
  compare: 'Compare',
};

/** All files on this computer that follow the library. */
export function FilesDialog({ sync }: { sync: Sync }) {
  const { engine } = sync;
  const views = useLinks();
  const folders = useLinkedFolders();
  const mayWrite = useMay('writeLibrary');
  const waiting = views.filter(({ description }) => description.action === 'allow');
  const [before, setBefore] = useState<LinkedBefore[]>([]);
  useEffect(() => {
    linkedBefore().then(setBefore, () => undefined);
  }, []);
  const lost = before.filter(({ psdId }) => views.every(({ link }) => link.psdId !== psdId));
  return (
    <Dialog
      title="Files on this computer"
      onClose={closeSyncDialog}
      isWide
      footer={
        mayWrite && (
          <button
            className="btn btn--secondary btn--md"
            type="button"
            onClick={() => openSyncDialog({ kind: 'reconnect' })}
          >
            Reconnect files…
          </button>
        )
      }
    >
      {mayWrite && lost.length > 0 && (
        <div className="sync-note" role="status">
          <span>
            {counted(lost.length, 'file')} you linked before {lost.length > 1 ? 'are' : 'is'} not
            connected in this browser.
          </span>
          <button
            className="btn btn--primary"
            type="button"
            onClick={() => openSyncDialog({ kind: 'reconnect' })}
          >
            Reconnect
          </button>
        </div>
      )}
      {waiting.length > 1 && (
        <div className="sync-note" role="status">
          <span>{counted(waiting.length, 'file')} need your permission again.</span>
          <button
            className="btn btn--primary"
            type="button"
            onClick={() => void engine.allow(waiting.map(({ link }) => link.id))}
          >
            Allow all
          </button>
        </div>
      )}
      {views.length === 0 && (
        <p className="dlg-text">
          {mayWrite
            ? 'No files are linked yet. Press “Edit in Photoshop” on a file of the library, or upload a file from this computer. Then both stay the same.'
            : 'No files are linked.'}
        </p>
      )}
      <ul className="sync-list" aria-label="Linked files">
        {views.map((view) => (
          <FileRow key={view.link.id} view={view} sync={sync} />
        ))}
      </ul>
      {folders.length > 0 && (
        <>
          <h3 className="sync-heading">Linked folders</h3>
          <ul className="sync-list" aria-label="Linked folders">
            {folders.map(({ id, handle, folder }) => (
              <li key={id} className="sync-row">
                <Icon name="folder" />
                <div className="sync-row__text">
                  <b>{handle.name}</b>
                  <small>
                    {mayWrite
                      ? `New Photoshop files in it are added to “${folder}”.`
                      : 'Paused. Your role cannot add files to the library.'}
                  </small>
                </div>
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => void engine.disconnectFolder(id)}
                >
                  Unlink
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

function detailOf(link: Link, { detail }: Description): string {
  if (detail) return detail;
  const { updatedAt } = link;
  const isNews = updatedAt !== undefined && Date.now() - updatedAt < JUST_NOW_MS;
  if (isNews) return `Updated ${timeAgo(new Date(updatedAt).toISOString())}. ${REOPEN}`;
  return link.place.join(' › ');
}

function FileRow({
  view: { link, description },
  sync: { engine },
}: {
  view: LinkView;
  sync: Sync;
}) {
  const mayWrite = useMay('writeLibrary');
  const { icon, label, tone, action } = description;
  const act = () => {
    if (action === 'compare') openSyncDialog({ kind: 'conflict', linkId: link.id });
    else if (action === 'allow') void engine.allow([link.id]);
    else void engine.update(link.id, true);
  };
  return (
    <li className="sync-row" aria-label={link.name}>
      <SyncStatus icon={icon} label={label} tone={tone} />
      <div className="sync-row__text">
        <b>{link.name}</b>
        <small title={link.place.join(' › ')}>{detailOf(link, description)}</small>
      </div>
      {action && (
        <button className="btn btn--primary" type="button" onClick={act}>
          {ACTIONS[action]}
        </button>
      )}
      <button
        className="icon-btn"
        type="button"
        aria-label={`More for ${link.name}`}
        aria-haspopup="menu"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          openMenuAt(box.left, box.bottom + 4, [
            {
              label: 'Open in the library',
              run: () => {
                closeSyncDialog();
                navigate(viewerPath(link.psdId));
              },
            },
            {
              label: 'Versions',
              run: () => openSyncDialog({ kind: 'versions', psdId: link.psdId }),
            },
            'separator',
            ...(mayWrite
              ? [
                  {
                    label: 'Also update the file on this computer',
                    checked: link.receives,
                    run: () => void engine.setReceives(link.id, !link.receives),
                  },
                ]
              : []),
            { label: 'Unlink', run: () => void engine.disconnect(link.id) },
          ]);
        }}
      >
        <Icon name="ellipsis" />
      </button>
    </li>
  );
}

export function SyncStatus({ icon, label, tone }: Pick<Description, 'icon' | 'label' | 'tone'>) {
  return (
    <span className={`sync-status is-${tone}`}>
      <Icon name={icon} />
      {label}
    </span>
  );
}

/** Finds linked files again after the address of the app has changed. */
export function ReconnectDialog({ sync: { engine } }: { sync: Sync }) {
  const [progress, setProgress] = useState<{ done: number; all: number }>();
  const [result, setResult] = useState<{ linked: string[]; unknown: string[] }>();
  const [failure, setFailure] = useState<string>();
  const start = async () => {
    setFailure(undefined);
    const folder = await pickFolder('psd-reconnect');
    if (!folder) return;
    try {
      const wanted = new Set((await linkedBefore()).map(({ psdId }) => psdId));
      setProgress({ done: 0, all: 0 });
      setResult(await engine.reconnect(folder, wanted, (done, all) => setProgress({ done, all })));
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setProgress(undefined);
    }
  };
  return (
    <Dialog
      title="Reconnect files"
      onClose={closeSyncDialog}
      footer={
        result ? (
          <button
            className="btn btn--primary btn--md"
            type="button"
            onClick={() => openSyncDialog({ kind: 'files' })}
          >
            Show files
          </button>
        ) : (
          <button
            className="btn btn--primary btn--md"
            type="button"
            disabled={progress !== undefined}
            onClick={() => void start().catch((error) => showToast(errorMessage(error)))}
          >
            Choose folder
          </button>
        )
      }
    >
      {!result && !progress && (
        <p className="dlg-text">
          When the address of Layerly changes, the browser forgets your linked files. Choose
          the folder they are in, and they are all found again by name and content.
        </p>
      )}
      {progress && (
        <p className="dlg-text sync-busy" role="status">
          <span className="spinner" aria-hidden="true" />
          Comparing file {Math.min(progress.done + 1, progress.all)} of {progress.all}…
        </p>
      )}
      {failure && <p role="alert">{failure}</p>}
      {result && (
        <div role="status">
          <p className="dlg-text">
            <b>{counted(result.linked.length, 'file')} connected.</b>{' '}
            {result.unknown.length > 0 &&
              `${counted(result.unknown.length, 'file')} in this folder could not be matched and stayed as they were:`}
          </p>
          <ul className="sync-unknown">
            {result.unknown.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
