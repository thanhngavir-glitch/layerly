import { Signal } from '@design-studio/editor-engine';
import type { PsdManifest } from '@design-studio/psd-io';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import { navigate } from '../../app/router.js';
import type { EditorSession } from '../../editor/session.js';
import { Icon } from '../../ui/Icon.js';
import { useSignal } from '../../ui/use-signal.js';
import { ComponentAssets } from '../components/index.js';
import {
  counted,
  fileUrl,
  LIBRARY_PATH,
  listFolders,
  openFile,
  openFolder,
  type PsdFile,
  type PsdFolderSummary,
} from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { LibraryLayers } from './LibraryLayers.js';
import { loadManifest } from './open-design.js';
import { placeLayers, startLibraryDrag, type LibraryItem } from './place-layers.js';
import './psd-design.css';

type Named = { id: string; name: string };
/** A folder, with the one that somebody came from. */
type OpenFolder = Named & { around?: OpenFolder };
/** Where somebody was in the library. It stays when they look at something else for a while. */
const place = new Signal<{ folder?: OpenFolder; file?: Named }>({});

/** What can be put on the canvas: components of this file, and layers of Photoshop files. */
export function AssetsPanel({ session }: { session: EditorSession }) {
  const { folder, file } = useSignal(place);
  const onPlace = (item: LibraryItem) => {
    void placeLayers(session, item);
    session.focusCanvas();
  };
  return (
    <section className="layers library" aria-label="Assets">
      {/* Looking through the library needs all the room there is. */}
      {!folder && <ComponentAssets session={session} />}
      <div className="sec-head">
        {folder && (
          <button
            className="icon-btn"
            type="button"
            aria-label={file ? 'Back to files' : 'Back to folders'}
            data-tip="Back"
            onClick={() => place.publish({ folder: file ? folder : folder.around })}
          >
            <Icon name="arrow-left" />
          </button>
        )}
        <span className="title library__title">{file?.name ?? folder?.name ?? 'PSD Library'}</span>
      </div>
      {!folder && <Folders />}
      {folder && !file && <Files key={folder.id} folder={folder} />}
      {folder && file && <OpenFile key={file.id} fileId={file.id} onPlace={onPlace} />}
    </section>
  );
}

/** Something from the server that is loaded again whenever one of its folders changes. */
function useLibrary<T>(
  load: () => Promise<T>,
  key: string,
  foldersOf: (content?: T) => string | readonly string[] = () => [],
) {
  const [state, setState] = useState<{ content?: T; failure?: string }>({});
  const [round, setRound] = useState(0);
  useLiveReload(
    () => {
      load().then(
        (content) => setState({ content }),
        (error) => {
          const isGone = error instanceof ApiError && error.status === 404;
          // A short interruption of the connection does not take away what is there.
          setState(({ content }) => ({
            content: isGone ? undefined : content,
            failure: isGone ? 'It is not in the library any more.' : errorMessage(error),
          }));
        },
      );
    },
    `${key} ${round}`,
    foldersOf(state.content),
  );
  return { ...state, retry: () => setRound(round + 1) };
}

function Notice({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="library__notice" role="status">
      <p className="ps__hint">{children}</p>
      {onRetry && (
        <button className="btn btn--secondary panel-btn" type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

function Folders() {
  const { content, failure, retry } = useLibrary<PsdFolderSummary[]>(listFolders, 'folders');
  if (!content)
    return <Notice onRetry={failure ? retry : undefined}>{failure ?? 'Loading…'}</Notice>;
  const folders = content.filter(({ parentId }) => !parentId);
  if (folders.length === 0)
    return (
      <div className="library__notice">
        <p className="ps__hint">There are no Photoshop files yet.</p>
        <button
          className="btn btn--secondary panel-btn"
          type="button"
          onClick={() => navigate(LIBRARY_PATH)}
        >
          Open PSD Library
        </button>
      </div>
    );
  return (
    <ul className="library__list" aria-label="Folders">
      <FolderItems folders={folders} />
    </ul>
  );
}

function FolderItems({ folders, around }: { folders: PsdFolderSummary[]; around?: OpenFolder }) {
  return folders.map(({ id, name, count }) => (
    <li key={id}>
      <button
        className="library__item"
        type="button"
        aria-label={name}
        onClick={() => place.publish({ folder: { id, name, around } })}
      >
        <span className="library__thumb">
          <Icon name="folder" />
        </span>
        <span className="library__text">
          <span>{name}</span>
          <small>{counted(count, 'file')}</small>
        </span>
      </button>
    </li>
  ));
}

const STATUS = { queued: 'Waiting to be processed', processing: 'Processing…', failed: 'Failed' };

function Files({ folder }: { folder: OpenFolder }) {
  const { content, failure, retry } = useLibrary(
    () => openFolder(folder.id),
    folder.id,
    (now) => [folder.id, ...(now?.below ?? [])],
  );
  if (!content)
    return <Notice onRetry={failure ? retry : undefined}>{failure ?? 'Loading…'}</Notice>;
  if (content.psds.length + content.folders.length === 0) return <Notice>This folder is empty.</Notice>;
  return (
    <ul className="library__list" aria-label="Files">
      <FolderItems folders={content.folders} around={folder} />
      {content.psds.map((file) => {
        const isReady = file.status === 'ready';
        return (
          <li key={file.id}>
            <button
              className="library__item"
              type="button"
              aria-label={file.name}
              disabled={!isReady}
              draggable={isReady}
              onDragStart={(event) => startLibraryDrag(event.dataTransfer, { file })}
              onClick={() => place.publish({ folder, file: { id: file.id, name: file.name } })}
            >
              <span className="library__thumb">
                {isReady ? (
                  <img src={fileUrl(file, 'thumbnail')} alt="" loading="lazy" draggable={false} />
                ) : (
                  <Icon name="image" />
                )}
              </span>
              <span className="library__text">
                <span>{file.name}</span>
                <small>
                  {file.status === 'ready'
                    ? `${file.width} × ${file.height} · ${counted(file.layerCount ?? 0, 'layer')}`
                    : STATUS[file.status]}
                </small>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function OpenFile({ fileId, onPlace }: { fileId: string; onPlace: (item: LibraryItem) => void }) {
  const { folder } = place.value;
  const {
    content: file,
    failure,
    retry,
  } = useLibrary<PsdFile>(
    () => openFile(fileId),
    fileId,
    // Somebody may have moved it since it was opened from this folder.
    (now) => now?.projectId ?? folder?.id ?? [],
  );
  const [opened, setOpened] = useState<{ hash: string; manifest: PsdManifest }>();
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const hash = file?.status === 'ready' ? file.hash : undefined;
  useEffect(() => {
    if (!file || !hash) return;
    let isActive = true;
    setProblem(undefined);
    loadManifest(file).then(
      (manifest) => isActive && setOpened({ hash, manifest }),
      (error) => isActive && setProblem(errorMessage(error)),
    );
    return () => {
      isActive = false;
    };
  }, [fileId, hash, attempt]);

  if (!file) return <Notice onRetry={failure ? retry : undefined}>{failure ?? 'Loading…'}</Notice>;
  if (problem) return <Notice onRetry={() => setAttempt(attempt + 1)}>{problem}</Notice>;
  if (file.status !== 'ready') return <Notice>{STATUS[file.status]}</Notice>;
  if (opened?.hash !== hash) return <Notice>Loading…</Notice>;
  return <LibraryLayers key={hash} file={file} manifest={opened!.manifest} onPlace={onPlace} />;
}
