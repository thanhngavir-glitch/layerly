import { formatKeys, isMac, Signal } from '@design-studio/editor-engine';
import type { Effect } from '@design-studio/effects';
import type { PsdManifest } from '@design-studio/psd-io';
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { api, ApiError, errorMessage } from '../../app/api.js';
import { holdPage } from '../../app/page-hold.js';
import { NO_LIBRARY_CHANGES, NO_NEW_COMMENTS, useMay } from '../../app/roles.js';
import { navigate, useSearch } from '../../app/router.js';
import { isWriting } from '../../editor/ThreadWindow.js';
import { rememberOpened } from '../../files/recents.js';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { copyName } from '../../ui/copy-text.js';
import { toggleMenu, type MenuItem } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { usePage } from '../../ui/use-page.js';
import { useSignal } from '../../ui/use-signal.js';
import { copyToDesign, openDesign } from '../psd-design/open-design.js';
import { AddEffectsDialog } from '../psd-effects/AddEffectsDialog.js';
import { effectMenu } from '../psd-effects/effect-menu.js';
import { EffectOverlay } from '../psd-effects/EffectOverlay.js';
import { effectsApi } from '../psd-effects/effects-api.js';
import { EffectsPanel } from '../psd-effects/EffectsPanel.js';
import type { PageEffects } from '../psd-effects/page-effects.js';
import { PickLayer } from '../psd-effects/PickLayer.js';
import { filesOf, type DroppedFile } from '../psd-effects/plan-drop.js';
import { useEffects, usePageEffects, type FileEffects } from '../psd-effects/use-effects.js';
import { DeleteDialog } from '../psd-library/dialogs.js';
import {
  counted,
  download,
  fileUrl,
  folderPath,
  LIBRARY_PATH,
  openFile,
  retryFile,
  reviewPath,
  REVIEWS_PATH,
  viewerPath,
  type PsdFile,
} from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { copyLink } from '../psd-library/parts.js';
import { CommentOverlay } from '../psd-review/CommentOverlay.js';
import { CommentsPanel } from '../psd-review/CommentsPanel.js';
import { shownThreads } from '../psd-review/shown-threads.js';
import { useComments, type Comments } from '../psd-review/use-comments.js';
import { PhotoshopSection } from '../psd-sync/index.js';
import {
  ChangeDialog,
  hasNews,
  PsdPlaneSection,
  sentOnly,
  useComparison,
  usePsdLinks,
  type PsdTasks,
} from '../plane/index.js';
import { ChangesOverlay, ChangesPanel } from './ChangesPanel.js';
import { ExportPanel } from './ExportPanel.js';
import { AreaSection, FileSection, PositionSection, WarningsSection } from './InfoSections.js';
import { copyWords, LayerTexts, textLayersIn } from './layer-texts.js';
import { LayerTree } from './LayerTree.js';
import type { PictureLink } from './drag-out.js';
import { linkOf, saveAsArranged } from './node-picture.js';
import { listenToKeys, type CommentKeys } from './viewer-keys.js';
import { TopBar } from './TopBar.js';
import { ViewerCanvas } from './ViewerCanvas.js';
import { WordsSection } from './WordsSection.js';
import type { Point } from './hit-test.js';
import { PsdViewer, type Tool } from './viewer.js';
import './viewer.css';
import '../psd-review/review.css';

type Tab = 'export' | 'comments' | 'effects';
const TAB_NAMES: Record<Tab, string> = {
  ...{ export: 'Export', comments: 'Comments', effects: 'Effects' },
};
/** What the person chose on this page. It stays when a new version of the file is shown. */
type Choices = {
  tool: Signal<Tool>;
  tab: Tab;
  onTab: (tab: Tab) => void;
  hidesPins: boolean;
  onTogglePins: () => void;
};

/** The task whose changes are marked, and the version that a comment names. */
type Compared = { code: string; from?: number };

/** One Photoshop file: its layers, how it looks, and what can be exported from it. */
export default function ViewerPage({ fileId }: { fileId: string }) {
  const [file, setFile] = useState<PsdFile>();
  /** Somebody replaced the file while there was something here that would be lost. */
  const [newer, setNewer] = useState<PsdFile>();
  const isArranged = useRef<() => boolean>(() => false);
  const [failure, setFailure] = useState<{ text: string; isGone: boolean }>();
  usePage(file?.name, 'editor');
  const comments = useComments(fileId, file?.projectId);
  const effects = useEffects(fileId, file?.projectId);
  const links = usePsdLinks(fileId, file?.projectId);
  const [isTelling, setTelling] = useState(false);
  const [tab, setTab] = useState<Tab>();
  const [tool] = useState(() => new Signal<Tool>('select'));
  const [hidesPins, setHidesPins] = useState(false);
  /** A comment belongs to the version that is on the page, so that one stays until it is sent. */
  const isCommenting = useRef(false);
  isCommenting.current = comments.draft !== undefined;

  /** The content that is on the page. */
  const shown = useRef<string>(undefined);
  const show = (next: PsdFile) => {
    // A new version of what is open already does not count as opening it.
    if (shown.current === undefined) rememberOpened('psds', next.id);
    // What was written is still there for a comment on the new version.
    if (shown.current !== next.hash && isCommenting.current) comments.close();
    shown.current = next.hash;
    setTab((chosen) => chosen ?? (next.openComments > 0 ? 'comments' : 'export'));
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
        const isBusy = isArranged.current() || isCommenting.current || isWriting();
        if (isReplaced && isBusy) return setNewer(next);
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
  // Once nothing is written any more, the new version does not have to wait.
  useEffect(() => {
    if (newer && !comments.draft && !isArranged.current() && !isWriting()) load();
  }, [comments.opened, comments.content]);

  const search = useSearch();
  const linkedId = search.get('thread') ?? undefined;
  const isLinked = linkedId !== undefined || search.has('comments');
  useEffect(() => {
    if (!isLinked || !file || (linkedId && !comments.content)) return;
    setTab('comments');
    if (linkedId) {
      const { threads, versions } = comments.content!;
      const linked = threads.find(({ id }) => id === linkedId);
      const about = versions.find(({ id }) => id === linked?.versionId);
      // The file is asked for again as well, and then this version is on the page.
      if (about && !about.isConflict && about.number > file.version) return;
      if (about && linked!.resolved && about.number !== file.version)
        return navigate(reviewPath(fileId, about.id, linkedId), { replace: true });
      comments.open({ threadId: linkedId, bringsIntoView: true });
    }
    navigate(viewerPath(fileId), { replace: true });
  }, [isLinked, linkedId, file, comments.content]);

  const latest = newer ?? file;
  const tasks = useSignal(links.state).links;
  const waiting =
    latest?.role === 'editor' ? tasks.filter((each) => hasNews(each, latest.version)) : [];
  const isWaiting = waiting.length > 0;
  const asksToTell = search.has('tell');
  useEffect(() => {
    if (!isWaiting) return setTelling(false);
    if (!asksToTell) return;
    setTelling(true);
    navigate(viewerPath(fileId), { replace: true });
  }, [isWaiting, asksToTell]);
  const code = search.get('changes');
  const compared = code ? { code, from: Number(search.get('from')) || undefined } : undefined;

  // A short interruption of the connection does not take away what is open.
  if (failure && !file)
    return (
      <div className="notice can-mark" role="alert">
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
  const onTab = (next: Tab) => {
    setTab(next);
    if (compared) navigate(viewerPath(fileId));
  };
  return (
    <>
      <OpenFile
        key={file.hash}
        file={file}
        comments={comments}
        effects={effects}
        choices={{
          ...{ tool, hidesPins, tab: tab ?? 'export', onTab },
          onTogglePins: () => setHidesPins(!hidesPins),
        }}
        tasks={{
          ...{ links, version: latest!.version },
          onTell: isWaiting ? () => setTelling(true) : undefined,
        }}
        compared={compared}
        isArranged={isArranged}
        onReload={load}
        onShowNewer={newer && (() => show(newer))}
      />
      {isTelling && isWaiting && (
        <ChangeDialog
          links={links}
          waiting={waiting}
          file={latest!}
          onClose={() => setTelling(false)}
        />
      )}
    </>
  );
}

function useViewer({ id, hash, status }: PsdFile, tool: Signal<Tool>, onReload: () => void) {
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
          (picture) => `/api/psds/${id}/pictures/${picture}?v=${picture}&of=${hash}`,
          tool,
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
  comments,
  effects,
  choices,
  tasks,
  compared,
  isArranged,
  onReload,
  onShowNewer,
}: {
  file: PsdFile;
  comments: Comments;
  effects: FileEffects;
  choices: Choices;
  tasks: PsdTasks;
  /** Shows what changed for a task instead of the tabs. */
  compared?: Compared;
  /** Tells the page whether there is something here that would be lost. */
  isArranged: { current: () => boolean };
  onReload: () => void;
  /** When the file has been replaced. */
  onShowNewer?: () => void;
}) {
  const { viewer, failure, retry } = useViewer(file, choices.tool, onReload);
  const [texts] = useState(() => new LayerTexts(file));
  const canEdit = file.role === 'editor';
  const page = usePageEffects(viewer, effects, canEdit);
  const effectCount = useSignal(effects.store.effects)?.length ?? file.effectCount;
  const { exportUrl } = effectsApi(file.id);
  const { shown, version, onComment, keys } = useFileComments(file, comments, choices, viewer);
  const tool = useSignal(choices.tool);
  const { tab, onTab } = choices;
  const unresolved = shown.filter(({ thread }) => !thread.resolved).length;
  const { comparison, error: compareError } = useComparison(file, compared?.code, compared?.from);
  const [change, setChange] = useState<number>();
  const [showsUnsent, setShowsUnsent] = useState(false);
  const listed =
    comparison && !showsUnsent
      ? sentOnly(comparison, (id) => viewer?.parentsOf(id) ?? [])
      : comparison;
  const [isDeleting, setDeleting] = useState(false);
  const [isPanning, setPanning] = useState(false);
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = true;
    return () => void (isOpen.current = false);
  }, []);
  /** What continues when the person leaves the page after all. */
  const [leave, setLeave] = useState<() => void>();
  const latestKeys = useRef(keys);
  latestKeys.current = keys;
  const latestPage = useRef(page);
  latestPage.current = page;
  useEffect(
    () =>
      viewer &&
      listenToKeys(
        viewer,
        () => copyWords(viewer, texts),
        setPanning,
        () => latestKeys.current,
        () => latestPage.current,
      ),
    [viewer],
  );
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
  /** Layers that were rearranged here are not in the PSD, so they can only go into a copy. */
  const showDesign = async (isCopy: boolean) => {
    if (!viewer) return;
    const isArranged = viewer.arrangement.isMoved.value;
    setConverting(true);
    try {
      const path =
        isCopy || isArranged
          ? await copyToDesign(file, viewer.manifest, {
              nodes: viewer.nodes,
              isVisible: viewer.isVisible,
              readPicture: (picture) => viewer.pictures.read(picture),
            })
          : await openDesign(file, viewer.manifest.children);
      if (isArranged && !isCopy)
        showToast('The layers were rearranged, so this is a design file of its own.');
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
  const mayReview = useMay('review');
  const processAgain = () =>
    void retryFile(file.id).catch((error) => showToast(errorMessage(error)));
  const changeItems: MenuItem[] = [
    'separator',
    { label: 'Delete…', danger: true, run: () => setDeleting(true) },
  ];
  const openFileMenu = (button: HTMLElement) =>
    toggleMenu(button, [...historyItems(page), ...fileItems]);
  const fileItems: MenuItem[] = [
    {
      label: 'Open as design file',
      disabled: !viewer || isConverting,
      run: () => void showDesign(false),
    },
    {
      label: 'Copy to a new design file',
      disabled: !viewer || isConverting,
      run: () => void showDesign(true),
    },
    { label: 'Download original', run: () => download(fileUrl(file, 'original')) },
    { label: 'Copy link', run: () => copyLink(viewerPath(file.id)) },
    { label: 'Copy name', run: () => copyName(file.name) },
    ...(canEdit ? changeItems : []),
    'separator',
    { label: 'Back to folder', run: () => navigate(folderPath(file.projectId)) },
    ...(mayReview ? [{ label: 'All reviews', run: () => navigate(REVIEWS_PATH) }] : []),
  ];
  const menuFor = (id: number): MenuItem[] => {
    const node = viewer?.node(id);
    if (!viewer || !node) return [];
    const ids = [...viewer.selection.value.ids];
    const isAnyOn = ids.some((each) => viewer.isVisible(viewer.node(each)!));
    const hasText = textLayersIn(viewer, ids).length > 0;
    const copyItems: MenuItem[] = [
      ...(hasText
        ? [
            {
              label: 'Copy text',
              keys: formatKeys('⌘C', isMac()),
              run: () => void copyWords(viewer, texts),
            },
          ]
        : []),
      ...(ids.length === 1 ? [{ label: 'Copy name', run: () => copyName(node.name) }] : []),
    ];
    return [
      ...copyItems,
      ...(copyItems.length > 0 ? (['separator'] as const) : []),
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

  const effectMenuFor = (effect: Effect): MenuItem[] =>
    page ? effectMenu(page, effect, { exportUrl: exportUrl(effect.id) }) : [];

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
          effects={page}
          effectMenuFor={effectMenuFor}
          onEffect={() => onTab('effects')}
          onComment={onComment}
        />
        {compared && listed?.toHash === file.hash && (
          <ChangesOverlay viewer={viewer} changes={listed.changes} chosen={change} />
        )}
        {page && <EffectOverlay page={page} mayEdit={canEdit} />}
        {page && <PickLayer page={page} />}
        <ViewerToolbar viewer={viewer} effects={page} onComment={keys.start} />
      </>
    );

  const drop = useEffectDrop(page, canEdit);
  return (
    <div className="app viewer" {...drop.props}>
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
        {viewer && (
          <LayerTree
            viewer={viewer}
            effects={page}
            effectMenuFor={effectMenuFor}
            linkOf={pictureOf}
            menuFor={menuFor}
          />
        )}
      </aside>
      <main className="stage" ref={drop.stage}>
        {stage}
        {drop.isOver && (
          <div className="viewer-drop">
            <span>{canEdit ? 'Drop to add as effects' : NO_LIBRARY_CHANGES}</span>
          </div>
        )}
        <CommentOverlay
          comments={comments}
          shown={shown}
          picture={viewer && { camera: viewer.camera, size: viewer.bounds }}
          hidesPins={choices.hidesPins && tool !== 'comment'}
          onFocus={viewer?.focus}
        />
        {onShowNewer && (
          <div className="viewer-replaced" role="status">
            There is a new version of this file.{' '}
            {viewer?.arrangement.isMoved.value
              ? 'Your arrangement is of the one before.'
              : 'What you see is the one before.'}
            <button className="btn btn--secondary" type="button" onClick={onShowNewer}>
              Show new version
            </button>
          </div>
        )}
      </main>
      <aside
        className="rp"
        aria-label={compared ? 'Changes' : TAB_NAMES[tab]}
        data-testid="right-panel"
      >
        <TopBar onDownload={() => download(fileUrl(file, 'original'))} onTell={tasks.onTell} />
        {compared && (
          <ChangesPanel
            file={file}
            viewer={viewer}
            links={tasks.links}
            code={compared.code}
            comparison={comparison}
            listed={listed}
            error={compareError}
            chosen={change}
            onChoose={setChange}
            onToggleAll={() => {
              setShowsUnsent(!showsUnsent);
              setChange(undefined);
            }}
            onClose={() => onTab('export')}
          />
        )}
        <div className="rp__tabs" hidden={compared !== undefined}>
          <div className="tabs" role="tablist" aria-label="Panel">
            <button
              className="tab"
              role="tab"
              type="button"
              aria-selected={tab === 'export'}
              onClick={() => onTab('export')}
            >
              Export
            </button>
            <button
              className="tab"
              role="tab"
              type="button"
              aria-selected={tab === 'comments'}
              aria-label={unresolved > 0 ? `Comments, ${unresolved} unresolved` : undefined}
              onClick={() => onTab('comments')}
            >
              Comments
              {unresolved > 0 && <span className="tab__count">{unresolved}</span>}
            </button>
            <button
              className="tab"
              role="tab"
              type="button"
              aria-selected={tab === 'effects'}
              aria-label={effectCount > 0 ? `Effects, ${effectCount}` : undefined}
              onClick={() => onTab('effects')}
            >
              Effects
              {effectCount > 0 && <span className="tab__count">{effectCount}</span>}
            </button>
          </div>
          {viewer && <ZoomButton viewer={viewer} />}
        </div>
        {!compared && tab === 'comments' && (
          <CommentsPanel
            comments={comments}
            shown={shown}
            emptyText="No comments on this file yet."
            hint={viewer && 'Press C or take the comment tool, then click the picture.'}
            pins={viewer && { areHidden: choices.hidesPins, onToggle: choices.onTogglePins }}
            onOpen={(threadId) => comments.open({ threadId, bringsIntoView: true })}
            onWrite={() => comments.write(version)}
          />
        )}
        {!compared &&
          tab === 'effects' &&
          (page ? (
            <EffectsPanel page={page} mayEdit={canEdit} exportUrl={exportUrl} onAdd={drop.pick} />
          ) : (
            <p className="ps__hint">Effects can be seen as soon as the layers are there.</p>
          ))}
        {/* An export goes on, and its settings stay, while somebody reads the comments. */}
        <div className="rp__body" hidden={compared !== undefined || tab !== 'export'}>
          <PsdPlaneSection psdId={file.id} name={file.name} tasks={tasks} />
          <PhotoshopSection psd={file} />
          {viewer && (
            <button
              className="btn btn--secondary btn--md panel-btn"
              type="button"
              disabled={isConverting}
              data-tip="Change this PSD here, together with your team"
              onClick={() => void showDesign(false)}
            >
              {isConverting ? 'Opening…' : 'Open as design file'}
            </button>
          )}
          {viewer ? (
            <Panels
              viewer={viewer}
              texts={texts}
              file={file}
              linkOf={pictureOf}
              onDownload={downloadPicture}
            />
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
      {drop.input}
      {page && drop.dropped && (
        <AddEffectsDialog
          page={page}
          {...drop.dropped}
          onClose={drop.close}
          onAdded={(count) => {
            onTab('effects');
            showToast(`${counted(count, 'effect')} added`);
          }}
        />
      )}
      {leave && <LeaveDialog onStay={() => setLeave(undefined)} onLeave={leave} />}
    </div>
  );
}

/** The comments that belong on the page while this version of the file is on it. */
function useFileComments(
  file: PsdFile,
  comments: Comments,
  { tool: toolSignal, onTab, onTogglePins }: Choices,
  viewer?: PsdViewer,
) {
  const tool = useSignal(toolSignal);
  const mayStart = useMay('startComments');
  const { content, draft, openId } = comments;
  const { threads = [], versions = [] } = content ?? {};
  /** What was not resolved when the person saw it here, or is in front of them. */
  const kept = useRef(new Set<string>());
  if (openId) kept.current.add(openId);
  const shown = shownThreads({
    ...{ threads, versions, number: file.version, kept: kept.current },
    size: viewer?.bounds,
  });
  for (const { thread } of shown) kept.current.add(thread.id);
  const version = versions.find(({ number }) => number === file.version);

  useEffect(() => {
    if (mayStart) return;
    if (tool === 'comment') toolSignal.publish('select');
    if (draft) comments.close();
  }, [mayStart]);
  // The place was chosen with the tool. Another tool gives it up, but not the text.
  useEffect(() => {
    if (tool !== 'comment' && draft?.place) comments.close();
  }, [tool]);

  const onComment = ({ x, y }: Point) => {
    const { width, height } = viewer!.bounds;
    const isInside = x >= 0 && y >= 0 && x <= width && y <= height;
    comments.placeAt(version, isInside ? { x: x / width, y: y / height } : undefined);
  };
  const keys: CommentKeys = {
    start: () => {
      onTab('comments');
      if (mayStart) toolSignal.publish('comment');
      else showToast(NO_NEW_COMMENTS);
    },
    togglePins: onTogglePins,
    stepBack: () => {
      if (comments.opened) comments.close();
      else if (tool === 'comment') toolSignal.publish('select');
      else return false;
      return true;
    },
  };
  return { shown, version, onComment, keys };
}

/** Files that are dropped anywhere on the page, or picked, become effects. */
function useEffectDrop(page: PageEffects | undefined, mayEdit: boolean) {
  const stage = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [isOver, setOver] = useState(false);
  const [dropped, setDropped] = useState<{ dropped: DroppedFile[]; at: Point }>();
  const middle = () => {
    const { width = 0, height = 0 } = page?.viewer.bounds ?? {};
    return { x: width / 2, y: height / 2 };
  };
  /** Next to the picture, nobody would find what was dropped there. */
  const placeOf = ({ clientX, clientY }: DragEvent): Point => {
    const { left, top } = stage.current!.getBoundingClientRect();
    const at = page!.viewer.camera.screenToWorld({ x: clientX - left, y: clientY - top });
    const { width, height } = page!.viewer.bounds;
    const isInside = at.x >= 0 && at.y >= 0 && at.x <= width && at.y <= height;
    return isInside ? at : middle();
  };
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  const props = {
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = mayEdit && page ? 'copy' : 'none';
      setOver(page !== undefined);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Without this the browser would leave the page and open the file.
      event.preventDefault();
      setOver(false);
      if (!page || !mayEdit) return;
      const at = placeOf(event);
      void filesOf(event.dataTransfer).then((files) => setDropped({ dropped: files, at }));
    },
  };
  const input = (
    <input
      ref={picker}
      type="file"
      multiple
      hidden
      aria-label="Effect files"
      onChange={(event) => {
        const files = [...(event.target.files ?? [])].map((file) => ({ file, folder: '' }));
        if (files.length > 0) setDropped({ dropped: files, at: middle() });
        // The same file can be picked again.
        event.target.value = '';
      }}
    />
  );
  return {
    ...{ stage, props, input, isOver, dropped },
    pick: () => picker.current?.click(),
    close: () => setDropped(undefined),
  };
}

function historyItems(page?: PageEffects): MenuItem[] {
  if (!page) return [];
  const { steps } = page;
  const mac = isMac();
  return [
    {
      label: 'Undo',
      keys: formatKeys('⌘Z', mac),
      disabled: !steps.canUndo,
      run: () => steps.undo(),
    },
    {
      label: 'Redo',
      keys: formatKeys('⇧⌘Z', mac),
      disabled: !steps.canRedo,
      run: () => steps.redo(),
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
    <div className="notice viewer-stage-note can-mark" role={isProblem ? 'alert' : 'status'}>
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

function ViewerToolbar({
  viewer,
  effects,
  onComment,
}: {
  viewer: PsdViewer;
  effects?: PageEffects;
  onComment: () => void;
}) {
  const tool = useSignal(viewer.tool);
  const mayStart = useMay('startComments');
  const button = (
    value: typeof tool,
    icon: 'mouse-pointer-2' | 'hand' | 'message-circle',
    name: string,
    key: string,
    take = () => viewer.tool.publish(value),
  ) => (
    <button
      className="tool"
      type="button"
      aria-pressed={tool === value}
      aria-label={name}
      data-tip={name}
      data-keys={key}
      data-tip-place="top-center"
      onClick={take}
    >
      <Icon name={icon} />
    </button>
  );
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      {button('select', 'mouse-pointer-2', 'Select', 'V')}
      {button('hand', 'hand', 'Hand', 'H')}
      {mayStart && button('comment', 'message-circle', 'Comment', 'C', onComment)}
      {effects && <EffectSwitch effects={effects} />}
    </div>
  );
}

/** Whether effects run for this person. Only there when the file has some. */
function EffectSwitch({ effects }: { effects: PageEffects }) {
  const count = useSignal(effects.store.effects)?.length ?? 0;
  const isOn = useSignal(effects.playback.isOn);
  if (count === 0) return null;
  return (
    <>
      <span className="toolbar__sep" aria-hidden="true" />
      <button
        className="tool effect-switch"
        type="button"
        aria-pressed={isOn}
        data-tip={isOn ? 'Stop effects and show how they start' : 'Run effects from the start'}
        data-keys="P"
        data-tip-place="top-center"
        onClick={() => effects.playback.toggle()}
      >
        <Icon name="sparkles" />
        Effects
        <span className="effect-switch__state" aria-hidden="true">
          {isOn ? 'On' : 'Off'}
        </span>
      </button>
      <button
        className="tool"
        type="button"
        disabled={!isOn}
        aria-label="Start effects again"
        data-tip="Start effects again"
        data-keys="⇧P"
        data-tip-place="top-center"
        onClick={() => effects.restart()}
      >
        <Icon name="rotate-ccw" />
      </button>
    </>
  );
}

function Panels({
  viewer,
  texts,
  file,
  linkOf,
  onDownload,
}: {
  viewer: PsdViewer;
  texts: LayerTexts;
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
          <span className="selection-name__text can-mark">
            {only ? only.name : counted(ids.size, 'layer')}
          </span>
        </div>
      )}
      {ids.size === 0 && !area && <FileSection file={file} />}
      <AreaSection viewer={viewer} />
      <WordsSection viewer={viewer} texts={texts} />
      <PositionSection viewer={viewer} />
      <ExportPanel viewer={viewer} fileName={file.name} linkOf={linkOf} onDownload={onDownload} />
      <WarningsSection viewer={viewer} />
    </>
  );
}
