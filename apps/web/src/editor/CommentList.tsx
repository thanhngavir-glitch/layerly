import { useState } from 'react';
import type { CommentThread } from '../app/comments-api.js';
import { notifications } from '../app/notifications.js';
import { timeAgo } from '../files/relative-time.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import type { CommentFilter } from './comments.js';
import { CommentBody } from './CommentWindow.js';
import type { EditorSession } from './session.js';

const STATES: [CommentFilter['state'], string][] = [
  ['open', 'Unresolved'],
  ['resolved', 'Resolved'],
  ['all', 'All'],
];
const EMPTY: Record<CommentFilter['state'], string> = {
  open: 'No open comments. Click the canvas to add one.',
  resolved: 'No resolved comments.',
  all: 'No comments yet. Click the canvas to add one.',
};

/** Takes the place of the properties while the comment tool is in use. */
export function CommentList({ session: { comments } }: { session: EditorSession }) {
  const threads = useSignal(comments.threads);
  const filter = useSignal(comments.filter);
  const opened = useSignal(comments.opened);
  const failure = useSignal(comments.failure);
  const news = useSignal(notifications);
  const [query, setQuery] = useState<string>();

  const wanted = query?.trim().toLowerCase() ?? '';
  const shown = threads.filter(
    (thread) =>
      comments.isListed(thread) &&
      thread.comments.some(({ body, author }) =>
        `${author.name}\n${body}`.toLowerCase().includes(wanted),
      ),
  );
  const filterItems = (): MenuItem[] => [
    ...STATES.map(([state, label]) => ({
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
  const item = (thread: CommentThread) => {
    const [first, ...replies] = thread.comments;
    const { author, createdAt } = first!;
    const classes = ['comment-item'];
    if (opened && 'threadId' in opened && opened.threadId === thread.id) classes.push('is-active');
    const isUnread = news.some(({ threadId, read }) => threadId === thread.id && !read);
    if (isUnread) classes.push('is-unread');
    return (
      <button
        key={thread.id}
        className={classes.join(' ')}
        type="button"
        onClick={() => comments.show(thread.id)}
      >
        <Avatar name={author.name} color={personColor(author.id)} />
        <div>
          <span className="who">
            {author.name}
            <span className="when">
              {timeAgo(createdAt)}
              {thread.resolved && ' · resolved'}
            </span>
          </span>
          <div className="body">
            <CommentBody comment={first!} />
          </div>
          {replies.length > 0 && (
            <div className="replies">
              {replies.length === 1 ? '1 reply' : `${replies.length} replies`}
            </div>
          )}
        </div>
      </button>
    );
  };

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
          aria-pressed={filter.state !== 'open' || filter.onlyOwn}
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
        <p className="ps__hint">{wanted ? 'No comments match.' : EMPTY[filter.state]}</p>
      ) : (
        <div className="comment-list">{shown.map(item)}</div>
      )}
    </div>
  );
}
