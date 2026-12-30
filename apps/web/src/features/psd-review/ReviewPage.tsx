import { useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import { useMay } from '../../app/roles.js';
import { navigate, useSearch } from '../../app/router.js';
import { rememberOpened } from '../../files/recents.js';
import { timeAgo } from '../../files/relative-time.js';
import { copyText } from '../../ui/copy-text.js';
import { Icon } from '../../ui/Icon.js';
import { openMenuAt } from '../../ui/Menu.js';
import { usePage } from '../../ui/use-page.js';
import {
  commentsPath,
  download,
  LIBRARY_PATH,
  openFile,
  reviewPath,
  REVIEWS_PATH,
  viewerPath,
  type PsdFile,
} from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { PickButtons } from '../psd-sync/PickVersion.js';
import { listVersions, versionUrl, type Version } from '../psd-sync/sync-api.js';
import { PickNote, VersionBadges } from '../psd-sync/VersionBadges.js';
import { TopBar } from '../psd-viewer/TopBar.js';
import '../psd-viewer/viewer.css';
import { CommentCount } from './CommentCount.js';
import { CommentOverlay } from './CommentOverlay.js';
import { CommentsPanel } from './CommentsPanel.js';
import { ReviewPicture } from './ReviewPicture.js';
import { shownThreads } from './shown-threads.js';
import { useComments } from './use-comments.js';
import { VersionThumbnail } from './VersionThumbnail.js';
import './review.css';

type Content = { file: PsdFile; versions: Version[] };
const NOTHING_KEPT: ReadonlySet<string> = new Set();

/** A file with all its versions, as it is right now. */
function useVersions(psdId: string) {
  const [content, setContent] = useState<Content>();
  const [failure, setFailure] = useState<{ text: string; isGone: boolean }>();
  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    Promise.all([openFile(psdId), listVersions(psdId)]).then(
      ([file, versions]) => {
        if (mine !== round.current) return;
        setContent({ file, versions });
        setFailure(undefined);
      },
      (error) => {
        if (mine !== round.current) return;
        const isGone = error instanceof ApiError && error.status === 404;
        if (isGone) setContent(undefined);
        setFailure({
          text: isGone ? 'It was deleted, or the link is not complete.' : errorMessage(error),
          isGone,
        });
      },
    );
  };
  useLiveReload(load, psdId, content?.file.projectId);
  return { content, failure, load };
}

/** An older version of a file, and what people say about it. The current one opens as the file. */
export default function ReviewPage({ psdId, versionId }: { psdId: string; versionId?: string }) {
  const linkedId = useSearch().get('thread') ?? undefined;
  const { content, failure, load } = useVersions(psdId);
  const comments = useComments(psdId, content?.file.projectId);
  const mayPick = useMay('pickVersions');
  const mayStart = useMay('startComments');
  const [showsAll, setShowsAll] = useState(false);
  usePage(content && `Comments on ${content.file.name}`, 'editor');

  const { versions = [] } = content ?? {};
  const threads = comments.content?.threads ?? [];
  const selected = versions.find(({ id }) => id === versionId);
  const linked = threads.find(({ id }) => id === linkedId);
  const go = (path: string) => navigate(path, { replace: true });
  const isFile = versionId === undefined || selected?.isCurrent === true;
  useEffect(() => {
    if (!content || (linkedId && !comments.content)) return;
    if (linked && linked.versionId !== versionId)
      return go(reviewPath(psdId, linked.versionId, linked.id));
    if (isFile) return go(linkedId ? viewerPath(psdId, linkedId) : commentsPath(psdId));
    if (!linkedId) return;
    comments.open({ threadId: linkedId, bringsIntoView: true });
    go(reviewPath(psdId, versionId));
  }, [content !== undefined, comments.content !== undefined, linkedId, versionId, isFile]);
  const isOpen = content !== undefined && !isFile;
  useEffect(() => {
    if (isOpen) rememberOpened('psds', psdId);
  }, [isOpen, psdId]);

  if (failure && !content)
    return (
      <div className="notice can-mark" role="alert">
        <h1>These comments cannot be opened</h1>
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
  if (!content || isFile) return <div className="notice">Opening comments…</div>;
  const { file } = content;

  const discussed = comments.content?.versions ?? [];
  const version = discussed.find(({ id }) => id === selected?.id);
  const ownOf = (number: number) =>
    shownThreads({ threads, versions: discussed, number, kept: NOTHING_KEPT }).filter(
      ({ other }) => other === undefined,
    );
  const own = selected ? ownOf(selected.number) : [];
  // In a list of everything each comment says which version it is about.
  const all = discussed
    .flatMap(({ number }) => ownOf(number).map((each) => ({ ...each, other: number })))
    .sort((a, b) => Number(a.thread.resolved) - Number(b.thread.resolved));
  const openThread = (id: string) => {
    const { versionId: about } = threads.find((each) => each.id === id)!;
    if (about === versionId) comments.open({ threadId: id, bringsIntoView: true });
    else navigate(reviewPath(psdId, about, id));
  };
  const tab = (isAll: boolean, label: string) => (
    <button
      className="tab"
      role="tab"
      type="button"
      aria-selected={showsAll === isAll}
      onClick={() => setShowsAll(isAll)}
    >
      {label}
    </button>
  );

  return (
    <div
      className="app viewer review"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) comments.close();
      }}
    >
      <aside className="lp" aria-label="Versions of the file">
        <div className="file-head">
          <button
            className="icon-btn"
            type="button"
            aria-label="Back to file"
            data-tip="Back to file"
            onClick={() => navigate(viewerPath(psdId))}
          >
            <Icon name="arrow-left" />
          </button>
          <div className="file-head__body">
            <div className="file-head__name">
              <span className="can-mark">{file.name}</span>
            </div>
            <div className="file-head__meta">
              <ReviewsLink />
            </div>
          </div>
        </div>
        <ul className="review-versions" aria-label="Versions">
          {versions.map((each) => (
            <li key={each.id}>
              <VersionRow
                psdId={psdId}
                version={each}
                isSelected={each.id === selected?.id}
                onClick={() => {
                  comments.close();
                  setShowsAll(false);
                  if (each.isCurrent) navigate(commentsPath(psdId));
                  else go(reviewPath(psdId, each.id));
                }}
              />
            </li>
          ))}
        </ul>
        {mayPick && selected && (
          <div className="review-foot">
            <PickButtons
              key={selected.id}
              psdId={psdId}
              version={selected}
              versions={versions}
              onChanged={(pickedId) => {
                // What was picked is the file from now on.
                if (pickedId) navigate(commentsPath(psdId));
                else load();
              }}
            />
          </div>
        )}
      </aside>
      <main className="stage">
        {selected ? (
          <>
            <ReviewPicture
              url={versionUrl(psdId, selected, 'preview')}
              label={`Version ${selected.number}`}
              onPlace={(place) => comments.placeAt(version, place)}
              canPlace={mayStart}
              missing={<NoPicture version={selected} />}
            >
              {(picture) => <CommentOverlay comments={comments} shown={own} picture={picture} />}
            </ReviewPicture>
            <div className="viewer-replaced" role="status">
              This is version {selected.number}, not the newest one.
              <button
                className="btn btn--primary"
                type="button"
                onClick={() => navigate(viewerPath(psdId))}
              >
                Open the file
              </button>
            </div>
          </>
        ) : (
          <div className="notice viewer-stage-note can-mark" role="alert">
            <h1>This version is not there any more</h1>
            <p>Old versions are removed after a while, or the link is not complete.</p>
            <button
              className="btn btn--primary btn--md"
              type="button"
              onClick={() => navigate(viewerPath(psdId))}
            >
              Open the file
            </button>
          </div>
        )}
      </main>
      <aside className="rp" aria-label="Comments" data-testid="right-panel">
        <TopBar
          onDownload={() =>
            download(versionUrl(psdId, selected ?? versions.find((v) => v.isCurrent)!, 'original'))
          }
        />
        <div className="rp__tabs">
          <div className="tabs" role="tablist" aria-label="Comments">
            {tab(false, 'This version')}
            {tab(true, 'All versions')}
          </div>
        </div>
        <CommentsPanel
          comments={comments}
          shown={showsAll ? all : own}
          emptyText={
            showsAll ? 'No comments on any version yet.' : 'No comments on this version yet.'
          }
          hint="Click the picture to pin a comment. Drag it to move around."
          onOpen={openThread}
          onWrite={selected && (() => comments.write(version))}
        />
      </aside>
    </div>
  );
}

function ReviewsLink() {
  if (!useMay('review')) return <span>Comments</span>;
  return (
    <a
      href={REVIEWS_PATH}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigate(REVIEWS_PATH);
      }}
    >
      All reviews
    </a>
  );
}

function VersionRow({
  psdId,
  version,
  isSelected,
  onClick,
}: {
  psdId: string;
  version: Version;
  isSelected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="review-version"
      type="button"
      aria-pressed={isSelected}
      onClick={onClick}
      onContextMenu={(event) => {
        event.preventDefault();
        const text = event.currentTarget.innerText.trim();
        const copy = () => void copyText(text, { done: 'Text copied' });
        openMenuAt(event.clientX, event.clientY, [
          { label: 'Open', run: onClick },
          { label: 'Copy text', run: copy },
        ]);
      }}
    >
      <VersionThumbnail psdId={psdId} version={version} />
      <span className="review-version__text">
        <span>
          <b>Version {version.number}</b>
          <VersionBadges version={version} />
        </span>
        <small>
          {version.author?.name ?? 'Somebody'} · {timeAgo(version.createdAt)}
        </small>
        <PickNote version={version} />
        <CommentCount open={version.openComments} resolved={version.resolvedComments} />
      </span>
    </button>
  );
}

function NoPicture({ version }: { version: Version }) {
  return (
    <div className="notice viewer-stage-note can-mark" role="status">
      <h1>No preview</h1>
      <p>There is no picture of version {version.number}. General comments still work.</p>
    </div>
  );
}
