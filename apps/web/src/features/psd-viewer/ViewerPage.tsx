import { formatKeys, isMac } from '@design-studio/editor-engine';
import type { PsdManifest } from '@design-studio/psd-io';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, errorMessage } from '../../app/api.js';
import { holdPage } from '../../app/page-hold.js';
import { navigate } from '../../app/router.js';
import { useAppStore } from '../../app/store.js';
import { accountItems } from '../../auth/account-menu.js';
import { Avatar, personColor } from '../../ui/Avatar.js';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { usePage } from '../../ui/use-page.js';
import { useSignal } from '../../ui/use-signal.js';
import { openAsDesign } from '../psd-design/open-design.js';
import { DeleteDialog } from '../psd-library/dialogs.js';
import {
  counted,
  download,
  fileUrl,
  folderPath,
  LIBRARY_PATH,
  openFile,
  retryFile,
  viewerPath,
  type PsdFile,
} from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { copyLink } from '../psd-library/parts.js';
import { PhotoshopSection } from '../psd-sync/index.js';
import { ExportPanel } from './ExportPanel.js';
import { AreaSection, FileSection, PositionSection, WarningsSection } from './InfoSections.js';
import { LayerTree } from './LayerTree.js';
import type { PictureLink } from './drag-out.js';
import { linkOf, saveAsArranged } from './node-picture.js';
import { listenToKeys } from './viewer-keys.js';
import { ViewerCanvas } from './ViewerCanvas.js';
import { PsdViewer } from './viewer.js';
import './viewer.css';

/** One Photoshop file: its layers, how it looks, and what can be exported from it. */
export default function ViewerPage({ fileId }: { fileId: string }) {
  const [file, setFile] = useState<PsdFile>();
  /** Somebody replaced the file while its layers were arranged here. */
  const [newer, setNewer] = useState<PsdFile>();
  const isArranged = useRef<() => boolean>(() => false);
  const [failure, setFailure] = useState<{ text: string; isGone: boolean }>();
  usePage(file?.name, 'editor');

  /** The content that is on the page. */
  const shown = useRef<string>(undefined);
  const show = (next: PsdFile) => {
    shown.current = next.hash;
    setNewer(undefined);
    setFile(next);
  };
  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    openFile(fileId).then(
      (next) => {
        if (mine !== round.current) return;
        setFailure(undefined);
        const isReplaced = shown.current !== undefined && shown.current !== next.hash;
        if (isReplaced && isArranged.current()) return setNewer(next);
        if (isReplaced) showToast('There is a new version of this file. Showing it now.');
        show(next);
      },
      (error) => {
        if (mine !== round.current) return;
        const isGone = error instanceof ApiError && error.status === 404;
        if (isGone) setFile(undefined);
        setFailure({
          text: isGone ? 'It was deleted, or the link is not complete.' : errorMessage(error),
          isGone,
        });
      },
    );
  };
  useLiveReload(load, fileId, file?.projectId);

  // A short interruption of the connection does not take away what is open.
  if (failure && !file)
    return (
      <div className="notice" role="alert">
        <h1>This file cannot be opened</h1>
        <p>{failure.text}</p>
        <button
          className="btn btn--primary btn--md"
          type="button"
          onClick={() => (failure.isGone ? navigate(LIBRARY_PATH) : load())}
        >
          {failure.isGone ? 'Back to the library' : 'Try again'}
        </button>
      </div>
    );
  if (!file) return <div className="notice">Opening file…</div>;
  return (
    <OpenFile
      key={file.hash}
      file={file}
      isArranged={isArranged}
      onReload={load}
      onShowNewer={newer && (() => show(newer))}
    />
  );
}

function useViewer({ id, hash, status }: PsdFile, onReload: () => void) {
  const [viewer, setViewer] = useState<PsdViewer>();
  const [failure, setFailure] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  // Its pictures may be made again while it is open, which is no reason to close it.
  const isReady = status === 'ready' || viewer !== undefined;
  useEffect(() => {
    if (!isReady) return;
    let opened: PsdViewer | undefined;
    let isActive = true;
    setFailure(undefined);
    api<PsdManifest>(fileUrl({ id, hash }, 'manifest'))
      .then((manifest) => {
        if (!isActive) return;
        opened = new PsdViewer(
          manifest,
          (picture) => `/api/psds/${id}/pictures/${picture}?v=${picture}`,
        );
        setViewer(opened);
      })
      .catch((error) => {
        if (!isActive) return;
        // Its pictures were gone and are being made again.
        if (error instanceof ApiError && error.code === 'not_ready') onReload();
        else setFailure(errorMessage(error));
      });
    return () => {
      isActive = false;
      opened?.dispose();
      setViewer(undefined);
    };
  }, [id, hash, isReady, attempt]);
  return { viewer, failure, retry: () => setAttempt(attempt + 1) };
}

function OpenFile({
  file,
  isArranged,
  onReload,
  onShowNewer,
}: {
  file: PsdFile;
  /** Tells the page whether there is something here that would be lost. */
  isArranged: { current: () => boolean };
  onReload: () => void;
  /** When the file has been replaced. */
  onShowNewer?: () => void;
}) {
  const { viewer, failure, retry } = useViewer(file, onReload);
  const [isDeleting, setDeleting] = useState(false);
  const [isPanning, setPanning] = useState(false);
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = true;
    return () => void (isOpen.current = false);
  }, []);
  /** What continues when the person leaves the page after all. */
  const [leave, setLeave] = useState<() => void>();
  useEffect(() => (viewer ? listenToKeys(viewer, setPanning) : undefined), [viewer]);
  useEffect(() => {
    if (!viewer) return;
    const isNeeded = () => viewer.arrangement.isMoved.value;
    isArranged.current = isNeeded;
    const release = holdPage(isNeeded, (go) => setLeave(() => go));
    return () => {
      isArranged.current = () => false;
      release();
    };
  }, [viewer]);

  // The server only has the pictures of the newest file.
  const pictureOf = (id: number): PictureLink | undefined =>
    viewer && !onShowNewer ? linkOf(viewer, file, id) : undefined;
  const downloadPicture = (id: number) => {
    const link = pictureOf(id);
    if (link) download(link.url);
    else void saveAsArranged(viewer!, id);
  };

  const [isConverting, setConverting] = useState(false);
  const openDesign = async () => {
    if (!viewer) return;
    setConverting(true);
    try {
      const path = await openAsDesign(file, viewer.manifest, {
        nodes: viewer.nodes,
        isVisible: viewer.isVisible,
        readPicture: (picture) => viewer.pictures.read(picture),
      });
      // The person may have gone somewhere else in the meantime.
      if (!isOpen.current) return;
      // The new file has the arrangement, so leaving this page does not lose it.
      viewer.arrangement.resetPlaces();
      navigate(path);
    } catch (error) {
      showToast(errorMessage(error));
    } finally {
      setConverting(false);
    }
  };
  const canEdit = file.role === 'editor';
  const processAgain = () =>
    void retryFile(file.id).catch((error) => showToast(errorMessage(error)));
  const change: MenuItem[] = [
    'separator',
    { label: 'Delete…', danger: true, run: () => setDeleting(true) },
  ];
  const openFileMenu = (button: HTMLElement) =>
    toggleMenu(button, [...historyItems(viewer), ...fileItems]);
  const fileItems: MenuItem[] = [
    {
      label: 'Open as design file',
      disabled: !viewer || isConverting,
      run: () => void openDesign(),
    },
    { label: 'Download original', run: () => download(fileUrl(file, 'original')) },
    { label: 'Copy link', run: () => copyLink(viewerPath(file.id)) },
    ...(canEdit ? change : []),
    'separator',
    { label: 'Back to folder', run: () => navigate(folderPath(file.projectId)) },
  ];
  const menuFor = (id: number): MenuItem[] => {
    const node = viewer?.node(id);
    if (!viewer || !node) return [];
    const ids = [...viewer.selection.value.ids];
    const isAnyOn = ids.some((each) => viewer.isVisible(viewer.node(each)!));
    return [
      { label: isAnyOn ? 'Hide' : 'Show', run: () => viewer.toggleVisible(ids) },
      { label: 'Zoom to selection', run: () => viewer.zoomToSelection() },
      {
        label: 'Select group',
        disabled: viewer.parentsOf(id).length === 0,
        run: () => viewer.select([viewer.parentsOf(id).at(-1)!.id]),
      },
      'separator',
      {
        label: 'Download PNG',
        disabled: ids.length > 1,
        run: () => downloadPicture(id),
      },
    ];
  };

  let stage: ReactNode;
  if (file.status === 'failed')
    stage = (
      <StageNote isProblem>
        <h1>This file could not be processed</h1>
        <p>{file.error}</p>
        <p>The original can still be downloaded.</p>
        {canEdit && (
          <button className="btn btn--primary btn--md" type="button" onClick={processAgain}>
            Try again
          </button>
        )}
      </StageNote>
    );
  else if (failure)
    stage = (
      <StageNote isProblem>
        <h1>The layers could not be loaded</h1>
        <p>{failure}</p>
        <button className="btn btn--primary btn--md" type="button" onClick={retry}>
          Try again
        </button>
      </StageNote>
    );
  else if (!viewer)
    stage = (
      <StageNote>
        <span className="spinner" aria-hidden="true" />
        <p>
          {file.status === 'queued' && 'Waiting to be processed…'}
          {file.status === 'processing' && 'Reading the layers…'}
          {file.status === 'ready' && 'Opening file…'}
        </p>
      </StageNote>
    );
  else
    stage = (
      <>
        <ViewerCanvas
          viewer={viewer}
          previewUrl={fileUrl(file, 'preview')}
          isPanning={isPanning}
          menuFor={menuFor}
        />
        <ViewerToolbar viewer={viewer} />
        {onShowNewer && (
          <div className="viewer-replaced" role="status">
            There is a new version of this file. Your arrangement is of the one before.
            <button className="btn btn--secondary" type="button" onClick={onShowNewer}>
              Show new version
            </button>
          </div>
        )}
      </>
    );

  return (
    <div className="app viewer">
      <aside className="lp" aria-label="Layers of the file">
        <div className="file-head">
          <button
            className="icon-btn"
            type="button"
            aria-label="Back to folder"
            data-tip="Back to folder"
            onClick={() => navigate(folderPath(file.projectId))}
          >
            <Icon name="arrow-left" />
          </button>
          <div className="file-head__body">
            <button
              className="file-head__name"
              type="button"
              aria-haspopup="menu"
              aria-expanded="false"
              onClick={(event) => openFileMenu(event.currentTarget)}
            >
              <span>{file.name}</span>
              <Icon name="chevron-down" className="i--sm" />
            </button>
            <div className="file-head__meta">{viewer && <LoadState viewer={viewer} />}</div>
          </div>
        </div>
        {viewer && <LayerTree viewer={viewer} linkOf={pictureOf} menuFor={menuFor} />}
      </aside>
      <main className="stage">{stage}</main>
      <aside className="rp" aria-label="Export" data-testid="right-panel">
        <TopBar onDownload={() => download(fileUrl(file, 'original'))} />
        <div className="rp__tabs">
          <div className="tabs" role="tablist" aria-label="Panel">
            <button className="tab" role="tab" type="button" aria-selected="true">
              Export
            </button>
          </div>
          {viewer && <ZoomButton viewer={viewer} />}
        </div>
        <div className="rp__body">
          <PhotoshopSection psd={file} />
          {viewer && (
            <button
              className="btn btn--secondary btn--md panel-btn"
              type="button"
              disabled={isConverting}
              data-tip="Make a design file with a picture for each layer"
              onClick={() => void openDesign()}
            >
              {isConverting ? 'Opening…' : 'Open as design file'}
            </button>
          )}
          {viewer ? (
            <Panels viewer={viewer} file={file} linkOf={pictureOf} onDownload={downloadPicture} />
          ) : (
            <FileSection file={file} />
          )}
        </div>
      </aside>
      {isDeleting && (
        <DeleteDialog
          kind="file"
          item={file}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            viewer?.arrangement.resetPlaces();
            navigate(folderPath(file.projectId));
          }}
        />
      )}
      {leave && <LeaveDialog onStay={() => setLeave(undefined)} onLeave={leave} />}
    </div>
  );
}

function historyItems(viewer?: PsdViewer): MenuItem[] {
  if (!viewer) return [];
  const { arrangement } = viewer;
  const mac = isMac();
  return [
    {
      label: 'Undo',
      keys: formatKeys('⌘Z', mac),
      disabled: !arrangement.canUndo,
      run: () => arrangement.undo(),
    },
    {
      label: 'Redo',
      keys: formatKeys('⇧⌘Z', mac),
      disabled: !arrangement.canRedo,
      run: () => arrangement.redo(),
    },
    'separator',
  ];
}

function LeaveDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  return (
    <Dialog
      title="Leave without your arrangement?"
      onClose={onStay}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onStay}>
            Stay
          </button>
          <button className="btn btn--danger btn--md" type="button" onClick={onLeave}>
            Leave
          </button>
        </>
      }
    >
      Layers that you moved go back to their places, because the arrangement is not saved. Export
      what you need before you leave.
    </Dialog>
  );
}

function StageNote({ isProblem = false, children }: { isProblem?: boolean; children: ReactNode }) {
  return (
    <div className="notice viewer-stage-note" role={isProblem ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

function LoadState({ viewer }: { viewer: PsdViewer }) {
  const { loaded, total, failed } = useSignal(viewer.pictures);
  const isLoading = !useSignal(viewer.showsLayers);
  if (failed > 0)
    return (
      <button className="viewer-retry" type="button" onClick={() => viewer.pictures.retry()}>
        {counted(failed, 'layer')} could not be loaded. Try again
      </button>
    );
  if (isLoading && total > 0)
    return <span role="status">{`Loading layers ${loaded} of ${total}`}</span>;
  return <span>Changes here are not saved</span>;
}

function TopBar({ onDownload }: { onDownload: () => void }) {
  const user = useAppStore((state) => state.user)!;
  return (
    <div className="rp__top">
      <span className="people-stack" />
      <button
        className="rp__me"
        type="button"
        aria-haspopup="menu"
        aria-expanded="false"
        aria-label="Your account"
        onClick={(event) =>
          toggleMenu(event.currentTarget, accountItems(), { placement: 'bottom-end' })
        }
      >
        <Avatar name={user.name} color={personColor(user.id)} />
        <Icon name="chevron-down" className="i--sm" />
      </button>
      <button
        className="btn btn--primary rp__share"
        type="button"
        data-tip="Download the original file"
        onClick={onDownload}
      >
        <Icon name="download" />
        Original
      </button>
    </div>
  );
}

function ZoomButton({ viewer }: { viewer: PsdViewer }) {
  const { zoom } = useSignal(viewer.camera);
  const mac = isMac();
  const zoomTo = (percent: number, keys?: string): MenuItem => ({
    label: `Zoom to ${percent}%`,
    keys: keys && formatKeys(keys, mac),
    run: () => viewer.zoomTo(percent / 100),
  });
  return (
    <button
      className="zoom"
      type="button"
      aria-haspopup="menu"
      aria-expanded="false"
      aria-label="Zoom"
      onClick={(event) =>
        toggleMenu(
          event.currentTarget,
          [
            { label: 'Zoom in', keys: formatKeys('⌘+', mac), run: () => viewer.zoomStep(1) },
            { label: 'Zoom out', keys: formatKeys('⌘-', mac), run: () => viewer.zoomStep(-1) },
            { label: 'Zoom to fit', keys: formatKeys('⇧1', mac), run: () => viewer.fit() },
            {
              label: 'Zoom to selection',
              keys: formatKeys('⇧2', mac),
              run: () => viewer.zoomToSelection(),
            },
            zoomTo(50),
            zoomTo(100, '⌘0'),
            zoomTo(200),
            zoomTo(800),
          ],
          { placement: 'bottom-end' },
        )
      }
    >
      <span>{Math.round(zoom * 100)}%</span>
      <Icon name="chevron-down" />
    </button>
  );
}

function ViewerToolbar({ viewer }: { viewer: PsdViewer }) {
  const tool = useSignal(viewer.tool);
  const button = (
    value: typeof tool,
    icon: 'mouse-pointer-2' | 'hand',
    name: string,
    key: string,
  ) => (
    <button
      className="tool"
      type="button"
      aria-pressed={tool === value}
      aria-label={name}
      data-tip={name}
      data-keys={key}
      data-tip-place="top-center"
      onClick={() => viewer.tool.publish(value)}
    >
      <Icon name={icon} />
    </button>
  );
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      {button('select', 'mouse-pointer-2', 'Select', 'V')}
      {button('hand', 'hand', 'Hand', 'H')}
    </div>
  );
}

function Panels({
  viewer,
  file,
  linkOf,
  onDownload,
}: {
  viewer: PsdViewer;
  file: PsdFile;
  linkOf: (id: number) => PictureLink | undefined;
  onDownload: (id: number) => void;
}) {
  const { ids } = useSignal(viewer.selection);
  const area = useSignal(viewer.area);
  const [first] = ids;
  const only = ids.size === 1 && first !== undefined ? viewer.node(first) : undefined;
  return (
    <>
      {ids.size > 0 && (
        <div className="selection-name">
          <span className="selection-name__text">
            {only ? only.name : counted(ids.size, 'layer')}
          </span>
        </div>
      )}
      {ids.size === 0 && !area && <FileSection file={file} />}
      <AreaSection viewer={viewer} />
      <PositionSection viewer={viewer} />
      <ExportPanel viewer={viewer} fileName={file.name} linkOf={linkOf} onDownload={onDownload} />
      <WarningsSection viewer={viewer} />
    </>
  );
}
