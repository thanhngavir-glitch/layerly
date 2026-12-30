import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { navigate } from '../../app/router.js';
import { useAppStore } from '../../app/store.js';
import { timeAgo } from '../../files/relative-time.js';
import { Workspace } from '../../files/Workspace.js';
import { copyName } from '../../ui/copy-text.js';
import { openMenuAt } from '../../ui/Menu.js';
import { commentsPath, reviewPath } from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { copyLink, EmptyState, LoadFailure } from '../psd-library/parts.js';
import { CommentCount } from './CommentCount.js';
import { PickNote } from '../psd-sync/VersionBadges.js';
import { loadFeed, markFeedSeen, type Feed, type SavedVersion } from './reviews-api.js';
import { VersionThumbnail } from './VersionThumbnail.js';
import { WaitingList } from './WaitingList.js';
import './review.css';

type View = 'all' | 'open' | 'waiting';
const PAGE = 50;
/** What the server gives at most. Older ones are in the versions of their files. */
const MOST = 500;

/** What people who look after the library go through. */
export default function ReviewsPage() {
  const [view, setView] = useState<View>('all');
  const tab = (value: View, label: string) => (
    <button
      className="tab"
      role="tab"
      type="button"
      aria-selected={view === value}
      onClick={() => setView(value)}
    >
      {label}
    </button>
  );
  return (
    <Workspace crumb="Reviews" page="reviews">
      <div className="fb-tabbar">
        <div className="tabs" role="tablist" aria-label="Which versions">
          {tab('all', 'All versions')}
          {tab('open', 'With unresolved comments')}
          {tab('waiting', 'Waiting for a pick')}
        </div>
      </div>
      {view === 'waiting' ? <WaitingList /> : <SavedLately key={view} onlyOpen={view === 'open'} />}
    </Workspace>
  );
}

/** What was saved lately in the whole library. */
function SavedLately({ onlyOpen }: { onlyOpen: boolean }) {
  const userId = useAppStore((state) => state.user?.id);
  const [feed, setFeed] = useState<Feed>();
  const [failure, setFailure] = useState<string>();
  const [limit, setLimit] = useState(PAGE);
  /** When the person was here before. What came after that stays marked during this visit. */
  const [before, setBefore] = useState<string | null>();

  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    loadFeed(limit, onlyOpen).then(
      (next) => {
        if (mine !== round.current) return;
        setFeed(next);
        setBefore((known) => (known === undefined ? next.seenAt : known));
        setFailure(undefined);
      },
      (error) => mine === round.current && setFailure(errorMessage(error)),
    );
  };
  useLiveReload(load, `${limit} ${onlyOpen}`);

  // Only what was really on the screen counts as seen.
  const newest = onlyOpen ? undefined : feed?.versions[0]?.createdAt;
  useEffect(() => {
    if (!newest) return;
    let isMarked = false;
    const mark = () => {
      if (isMarked || document.visibilityState !== 'visible') return;
      isMarked = true;
      void markFeedSeen(newest).catch(() => undefined);
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [newest]);

  const isNew = ({ createdAt, author }: SavedVersion) =>
    typeof before === 'string' && createdAt > before && author?.id !== userId;
  if (failure && !feed) return <LoadFailure text={failure} onRetry={load} />;
  if (!feed) return <div className="fb-empty">Loading versions…</div>;
  if (feed.versions.length === 0)
    return (
      <EmptyState icon="message-circle">
        <div>
          {onlyOpen
            ? 'All comments are resolved.'
            : 'Nothing was saved yet. New versions of Photoshop files show up here.'}
        </div>
      </EmptyState>
    );
  return (
    <>
      <ul className="review-feed" aria-label="Saved versions">
        {feed.versions.map((version) => (
          <li key={version.id}>
            <SavedRow version={version} isNew={isNew(version)} />
          </li>
        ))}
      </ul>
      {feed.hasMore && limit < MOST && (
        <button
          className="btn btn--secondary btn--md review-more"
          type="button"
          onClick={() => setLimit(Math.min(MOST, limit + PAGE))}
        >
          Show more
        </button>
      )}
    </>
  );
}

function SavedRow({ version, isNew }: { version: SavedVersion; isNew: boolean }) {
  const { psd, folder, number, author, createdAt } = version;
  // The file shows what is still to do from all its versions.
  const isInFile = version.isCurrent || version.openComments > 0;
  const path = isInFile ? commentsPath(psd.id) : reviewPath(psd.id, version.id);
  return (
    <a
      className="review-row"
      href={path}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigate(path);
      }}
      // Pulling at a link drags it, so its name cannot be marked.
      onContextMenu={(event) => {
        event.preventDefault();
        openMenuAt(event.clientX, event.clientY, [
          { label: 'Open', run: () => navigate(path) },
          { label: 'Open in new tab', run: () => window.open(path, '_blank', 'noopener') },
          { label: 'Copy link', run: () => copyLink(path) },
          { label: 'Copy name', run: () => copyName(psd.name) },
        ]);
      }}
    >
      <VersionThumbnail psdId={psd.id} version={version} />
      <span className="review-row__text">
        <span className="review-row__name">
          <b>{psd.name}</b>
          {isNew && <span className="badge badge--accent">New</span>}
          {version.isPicked && <span className="badge badge--accent">Picked</span>}
          {version.isConflict && <span className="badge">Kept from a conflict</span>}
        </span>
        <span>
          Version {number} · {folder}
        </span>
        <span>
          {author?.name ?? 'Somebody'} · {timeAgo(createdAt)}
        </span>
        <PickNote version={version} />
      </span>
      <CommentCount open={version.openComments} resolved={version.resolvedComments} />
    </a>
  );
}
