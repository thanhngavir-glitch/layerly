import { useState } from 'react';
import type { CommentThread } from '../app/comments-api.js';
import { notifications } from '../app/notifications.js';
import { useMay } from '../app/roles.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import type { CommentFilter } from './comments.js';
import { CommentItem } from './CommentItem.js';
import { openFirst } from './CommentMessage.js';
import type { EditorSession } from './session.js';

export const COMMENT_STATES: [CommentFilter['state'], string][] = [
  ['all', 'All'],
  ['open', 'Unresolved'],
  ['resolved', 'Resolved'],
];
const EMPTY: Record<CommentFilter['state'], string> = {
  open: 'No open comments.',
  resolved: 'No resolved comments.',
  all: 'No comments yet.',
};

/** Takes the place of the properties while the comment tool is in use. */
export function CommentList({ session: { comments } }: { session: EditorSession }) {
  const threads = useSignal(comments.threads);
  const filter = useSignal(comments.filter);
  const opened = useSignal(comments.opened);
  const failure = useSignal(comments.failure);
  const news = useSignal(notifications);
  const mayStart = useMay('startComments');
  const [query, setQuery] = useState<string>();

  const wanted = query?.trim().toLowerCase() ?? '';
  const shown = openFirst(
    threads.filter(
      (thread) =>
        comments.isListed(thread) &&
        thread.comments.some(({ body, author }) =>
          `${author.name}\n${body}`.toLowerCase().includes(wanted),
        ),
    ),
  );
  const filterItems = (): MenuItem[] => [
    ...COMMENT_STATES.map(([state, label]) => ({
      label,
      checked: filter.state === state,
      run: () => comments.filter.publish({ ...filter, state }),
    })),
    'separator',
    {
      label: 'Only your threads',
      checked: filter.onlyOwn,
      run: () => comments.filter.publish({ ...filter, onlyOwn: !filter.onlyOwn }),
    },
  ];
  const openId = opened && 'threadId' in opened ? opened.threadId : undefined;
  const item = (thread: CommentThread) => (
    <CommentItem
      key={thread.id}
      thread={thread}
      isActive={thread.id === openId}
      isUnread={news.some(({ threadId, read }) => threadId === thread.id && !read)}
      onClick={() => comments.show(thread.id)}
    />
  );

  return (
    <div className="rp__body">
      <div className="ps__head" style={{ height: 40 }}>
        <span className="ps__title">Comments</span>
        <button
          className="icon-btn"
          type="button"
          aria-label="Search comments"
          aria-pressed={query !== undefined}
          onClick={() => setQuery(query === undefined ? '' : undefined)}
        >
          <Icon name="search" />
        </button>
        <button
          className="icon-btn"
          type="button"
          aria-label="Filter comments"
          aria-haspopup="menu"
          aria-pressed={filter.state !== 'all' || filter.onlyOwn}
          onClick={(event) =>
            toggleMenu(event.currentTarget, filterItems(), { placement: 'bottom-end' })
          }
        >
          <Icon name="filter" />
        </button>
      </div>
      {query !== undefined && (
        <div className="comment-search">
          <input
            type="search"
            aria-label="Search in comments"
            placeholder="Search"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setQuery(undefined)}
          />
        </div>
      )}
      {failure ? (
        <p className="ps__hint" role="alert">
          {failure}{' '}
          <button className="btn btn--secondary" type="button" onClick={() => void comments.load()}>
            Try again
          </button>
        </p>
      ) : shown.length === 0 ? (
        <p className="ps__hint">
          {wanted ? 'No comments match.' : EMPTY[filter.state]}
          {!wanted && filter.state !== 'resolved' && mayStart && ' Click the canvas to add one.'}
        </p>
      ) : (
        <div className="comment-list">{shown.map(item)}</div>
      )}
    </div>
  );
}
