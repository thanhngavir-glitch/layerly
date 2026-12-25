import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyLink } from '../../app/links.js';
import { markPsdCommentsRead, psdCommentNotices } from '../../app/notifications.js';
import { NO_NEW_COMMENTS, useMay } from '../../app/roles.js';
import { navigate, useSearch } from '../../app/router.js';
import { useAppStore } from '../../app/store.js';
import { CommentField } from '../../editor/CommentField.js';
import { CommentItem } from '../../editor/CommentItem.js';
import { COMMENT_STATES } from '../../editor/CommentList.js';
import {
  attempt,
  CommentMessage,
  openFirst,
  RemovalDialog,
  ResolvedMark,
  threadRemoval,
  useMayDelete,
  type Removal,
} from '../../editor/CommentMessage.js';
import type { CommentFilter } from '../../editor/comments.js';
import { timeAgo } from '../../files/relative-time.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { usePage } from '../../ui/use-page.js';
import { useSignal } from '../../ui/use-signal.js';
import {
  download,
  LIBRARY_PATH,
  reviewPath,
  REVIEWS_PATH,
  viewerPath,
  type PsdFile,
} from '../psd-library/library.js';
import { PickButtons } from '../psd-sync/PickVersion.js';
import { versionUrl, type Version } from '../psd-sync/sync-api.js';
import { PickNote, VersionBadges } from '../psd-sync/VersionBadges.js';
import { TopBar } from '../psd-viewer/TopBar.js';
import '../psd-viewer/viewer.css';
import { CommentCount } from './CommentCount.js';
import { ReviewPicture } from './ReviewPicture.js';
import type { PicturePlace, PsdThread } from './reviews-api.js';
import { useReviews, type Reviews } from './use-reviews.js';
import { VersionThumbnail } from './VersionThumbnail.js';
import './review.css';

/** What people are writing, kept while they look at something else. */
const drafts = new Map<string, string>();

/** The versions of one file, and what people say about each of them. */
export default function ReviewPage({ psdId, versionId }: { psdId: string; versionId?: string }) {
  const threadId = useSearch().get('thread') ?? undefined;
  const reviews = useReviews(psdId);
  const { content, failure, load } = reviews;
  const mayStart = useMay('startComments');
  const mayPick = useMay('pickVersions');
  /** A comment that is not sent yet, with its place unless it is about the whole version. */
  const [draft, setDraft] = useState<{ versionId: string; place?: PicturePlace }>();
  const [state, setState] = useState<CommentFilter['state']>('all');
  // Whoever comes from the file wants to know what there is at all.
  const [showsAll, setShowsAll] = useState(versionId === undefined);
  usePage(content && `Comments on ${content.file.name}`, 'editor');
  useEffect(() => {
    document.body.classList.add('show-comments');
    return () => document.body.classList.remove('show-comments');
  }, []);

  const { versions = [], threads = [] } = content ?? {};
  const thread = threads.find(({ id }) => id === threadId);
  const wanted = thread?.versionId ?? versionId;
  const selected = versions.find((version) =>
    wanted === undefined ? version.isCurrent : version.id === wanted,
  );
  const go = (toVersion: string | undefined, toThread?: string) =>
    navigate(reviewPath(psdId, toVersion, toThread), { replace: true });
  // Somebody may save another version meanwhile, and the page stays with this one.
  const settled = selected && selected.id !== versionId ? selected.id : undefined;
  useEffect(() => {
    if (settled) go(settled, threadId);
  }, [settled]);

  /** A version that was just picked and may not be in the list yet. */
  const [pickedId, setPickedId] = useState<string>();
  const isListedNow = versions.some(({ id }) => id === pickedId);
  useEffect(() => {
    if (!isListedNow) return;
    setPickedId(undefined);
    go(pickedId);
  }, [isListedNow]);

  const notices = useSignal(psdCommentNotices);
  const isUnread = ({ id }: PsdThread) =>
    notices.some((notice) => notice.threadId === id && !notice.read);
  const isNews = thread !== undefined && isUnread(thread);
  useEffect(() => {
    if (isNews) void markPsdCommentsRead(threadId).catch(() => undefined);
  }, [isNews, threadId]);

  if (failure && !content)
    return (
      <div className="notice" role="alert">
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
  if (!content) return <div className="notice">Opening comments…</div>;
  const { file } = content;

  const writing = mayStart && draft && draft.versionId === selected?.id ? draft : undefined;
  const open = (id?: string) => {
    setDraft(undefined);
    go(selected?.id, id);
  };
  const write = (place?: PicturePlace) => {
    if (!mayStart) return threadId ? open(undefined) : showToast(NO_NEW_COMMENTS);
    open(undefined);
    setDraft({ versionId: selected!.id, place });
  };
  const isListed = ({ resolved }: PsdThread) =>
    state === 'all' || resolved === (state === 'resolved');
  const ofVersion = threads.filter((each) => each.versionId === selected?.id);
  const pins = ofVersion.filter(
    (each) => each.x !== null && (isListed(each) || each.id === threadId),
  );

  let panel: ReactNode;
  if (thread && selected)
    panel = (
      <ThreadPanel
        key={thread.id}
        thread={thread}
        version={selected}
        reviews={reviews}
        psdId={psdId}
        onClose={() => open(undefined)}
      />
    );
  else if (threadId)
    panel = (
      <>
        <PanelHead title="Comment" onBack={() => open(undefined)} />
        <p className="ps__hint" role="status">
          This comment is not there any more.
        </p>
      </>
    );
  else if (writing)
    panel = (
      <NewThreadPanel
        key={writing.versionId}
        version={selected!}
        place={writing.place}
        reviews={reviews}
        onClose={() => setDraft(undefined)}
      />
    );
  else
    panel = (
      <ThreadList
        threads={openFirst(newestFirst(showsAll ? threads : ofVersion, versions).filter(isListed))}
        versions={versions}
        showsAll={showsAll}
        onShowAll={setShowsAll}
        state={state}
        onState={setState}
        isUnread={isUnread}
        onOpen={open}
        onWrite={selected && mayStart ? () => write() : undefined}
      />
    );

  return (
    <div
      className="app viewer review"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        if (threadId || writing) open(undefined);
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
              <span>{file.name}</span>
            </div>
            <div className="file-head__meta">
              <ReviewsLink />
            </div>
          </div>
        </div>
        <ul className="review-versions" aria-label="Versions">
          {versions.map((version) => (
            <li key={version.id}>
              <VersionRow
                psdId={psdId}
                version={version}
                isSelected={version.id === selected?.id}
                onClick={() => {
                  setDraft(undefined);
                  setShowsAll(false);
                  go(version.id);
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
              onChanged={(id) => {
                setPickedId(id);
                load();
              }}
            />
          </div>
        )}
      </aside>
      <main className="stage">
        {selected ? (
          <ReviewPicture
            // The picture of the newest version may still be in the making.
            key={selected.isCurrent ? file.status : 'older'}
            url={versionUrl(psdId, selected, 'preview')}
            label={`Version ${selected.number}`}
            threads={pins}
            openId={thread?.id}
            draft={writing?.place}
            onOpen={open}
            onPlace={write}
            canPlace={mayStart}
            missing={<NoPicture version={selected} file={file} />}
          />
        ) : (
          <div className="notice viewer-stage-note" role="alert">
            <h1>This version is not there any more</h1>
            <p>Old versions are removed after a while, or the link is not complete.</p>
            <button
              className="btn btn--primary btn--md"
              type="button"
              onClick={() => go(versions.find(({ isCurrent }) => isCurrent)?.id)}
            >
              Show the newest version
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
        {panel}
      </aside>
    </div>
  );
}

/** By version, and in each of them by when they were started. */
function newestFirst(threads: readonly PsdThread[], versions: readonly Version[]): PsdThread[] {
  const place = new Map(versions.map(({ id }, index) => [id, index]));
  return [...threads].sort(
    (a, b) =>
      (place.get(a.versionId) ?? 0) - (place.get(b.versionId) ?? 0) ||
      b.createdAt.localeCompare(a.createdAt),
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
    <button className="review-version" type="button" aria-pressed={isSelected} onClick={onClick}>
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

function NoPicture({ version, file }: { version: Version; file: PsdFile }) {
  const isComing = version.isCurrent && (file.status === 'queued' || file.status === 'processing');
  if (isComing)
    return (
      <div className="notice viewer-stage-note" role="status">
        <span className="spinner" aria-hidden="true" />
        <p>The picture of this version is being made…</p>
      </div>
    );
  return (
    <div className="notice viewer-stage-note" role="status">
      <h1>No preview</h1>
      <p>There is no picture of version {version.number}. General comments still work.</p>
    </div>
  );
}

function PanelHead({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="popover__head review-head">
      <button
        className="icon-btn"
        type="button"
        aria-label="Back to all comments"
        data-tip="Back to all comments"
        onClick={onBack}
      >
        <Icon name="arrow-left" />
      </button>
      <span className="title">{title}</span>
      {children}
    </div>
  );
}

function ThreadList({
  threads,
  versions,
  showsAll,
  onShowAll,
  state,
  onState,
  isUnread,
  onOpen,
  onWrite,
}: {
  threads: readonly PsdThread[];
  versions: readonly Version[];
  showsAll: boolean;
  onShowAll: (all: boolean) => void;
  state: CommentFilter['state'];
  onState: (state: CommentFilter['state']) => void;
  isUnread: (thread: PsdThread) => boolean;
  onOpen: (threadId: string) => void;
  /** Missing for people who may not start a thread. */
  onWrite?: () => void;
}) {
  const tab = (isAll: boolean, label: string) => (
    <button
      className="tab"
      role="tab"
      type="button"
      aria-selected={showsAll === isAll}
      onClick={() => onShowAll(isAll)}
    >
      {label}
    </button>
  );
  const noteOf = ({ versionId, x }: PsdThread) => {
    const number = versions.find(({ id }) => id === versionId)?.number;
    const parts = [showsAll && `Version ${number}`, x === null && 'General comment'];
    return parts.filter(Boolean).join(' · ');
  };
  const empty = {
    all: showsAll ? 'No comments on any version yet.' : 'No comments on this version yet.',
    open: 'No unresolved comments.',
    resolved: 'No resolved comments.',
  }[state];
  return (
    <>
      <div className="rp__tabs">
        <div className="tabs" role="tablist" aria-label="Comments">
          {tab(false, 'This version')}
          {tab(true, 'All versions')}
        </div>
        <button
          className="icon-btn"
          type="button"
          aria-label="Filter comments"
          aria-haspopup="menu"
          aria-pressed={state !== 'all'}
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              COMMENT_STATES.map(([value, label]) => ({
                label,
                checked: state === value,
                run: () => onState(value),
              })),
              { placement: 'bottom-end' },
            )
          }
        >
          <Icon name="filter" />
        </button>
      </div>
      <div className="rp__body">
        {threads.length === 0 ? (
          <p className="ps__hint review-empty">{empty}</p>
        ) : (
          <div className="comment-list">
            {threads.map((thread) => (
              <CommentItem
                key={thread.id}
                thread={thread}
                note={noteOf(thread)}
                isUnread={isUnread(thread)}
                onClick={() => onOpen(thread.id)}
              />
            ))}
          </div>
        )}
      </div>
      {onWrite && (
        <div className="review-foot">
          <p>Click the picture to pin a comment. Drag it to move around.</p>
          <button className="btn btn--secondary btn--md" type="button" onClick={onWrite}>
            <Icon name="message-circle" />
            Add a general comment
          </button>
        </div>
      )}
    </>
  );
}

type PanelProps = { version: Version; reviews: Reviews; onClose: () => void };

function usePeople({ content }: Reviews) {
  const userId = useAppStore((state) => state.user?.id);
  return content!.people.filter(({ id }) => id !== userId);
}

function NewThreadPanel({
  version,
  place,
  reviews,
  onClose,
}: PanelProps & { place?: PicturePlace }) {
  const people = usePeople(reviews);
  const key = `new ${version.id}`;
  return (
    <>
      <PanelHead title="New comment" onBack={onClose} />
      <p className="thread__note">
        {place ? 'Pinned to the picture of' : 'About all of'} version {version.number}
      </p>
      <CommentField
        // A click at another place goes on with the same text.
        key={place && `${place.x} ${place.y}`}
        label="Add a comment"
        placeholder="Add a comment, @mention someone"
        initial={drafts.get(key) ?? ''}
        people={people}
        onChange={(text) => drafts.set(key, text)}
        onSend={(text) =>
          attempt(async () => {
            await reviews.start(version.id, place, text);
            drafts.delete(key);
            onClose();
          })
        }
      />
    </>
  );
}

function ThreadPanel({
  thread,
  version,
  psdId,
  reviews,
  onClose,
}: PanelProps & { thread: PsdThread; psdId: string }) {
  const people = usePeople(reviews);
  const mayDelete = useMayDelete();
  const [removal, setRemoval] = useState<Removal>();
  const messages = useRef<HTMLDivElement>(null);
  const { id, resolved, comments } = thread;
  useEffect(() => {
    const { current } = messages;
    if (current) current.scrollTop = current.scrollHeight;
  }, [comments.length]);

  const setResolved = () =>
    void attempt(async () => {
      await reviews.resolve(id, !resolved);
      if (resolved) return;
      onClose();
      showToast('Thread resolved', {
        label: 'Undo',
        run: () => void attempt(async () => void (await reviews.resolve(id, false))),
      });
    });
  const items = (): MenuItem[] => [
    { label: 'Copy link', run: () => copyLink(reviewPath(psdId, version.id, id)) },
    'separator',
    {
      label: 'Delete thread…',
      danger: true,
      disabled: !comments.every(mayDelete),
      run: () => setRemoval(threadRemoval(() => reviews.remove(id).then(onClose))),
    },
  ];
  return (
    <section className="review-thread" aria-label="Comment thread">
      <PanelHead title={`Version ${version.number}`} onBack={onClose}>
        {resolved && <ResolvedMark />}
        <button className="btn btn--secondary" type="button" onClick={setResolved}>
          {resolved ? 'Reopen' : 'Resolve'}
        </button>
        <button
          className="icon-btn"
          type="button"
          aria-label="More"
          aria-haspopup="menu"
          onClick={(event) =>
            toggleMenu(event.currentTarget, items(), { placement: 'bottom-end', compact: true })
          }
        >
          <Icon name="ellipsis" />
        </button>
      </PanelHead>
      <div ref={messages} className="thread__msgs">
        {thread.x === null && <p className="thread__note">General comment</p>}
        {comments.map((comment) => (
          <CommentMessage
            key={comment.id}
            comment={comment}
            people={people}
            onEdit={async (text) => void (await reviews.edit(id, comment.id, text))}
            onRemove={() =>
              reviews.removeComment(id, comment.id).then(() => {
                if (comments.length === 1) onClose();
              })
            }
          />
        ))}
      </div>
      <CommentField
        label="Reply"
        placeholder="Reply, @mention someone"
        initial={drafts.get(id) ?? ''}
        people={people}
        onChange={(text) => drafts.set(id, text)}
        onSend={(text) =>
          attempt(async () => {
            await reviews.reply(id, text);
            drafts.delete(id);
          })
        }
      />
      {removal && <RemovalDialog removal={removal} onClose={() => setRemoval(undefined)} />}
    </section>
  );
}
