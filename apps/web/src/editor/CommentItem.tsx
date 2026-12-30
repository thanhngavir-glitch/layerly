import type { Thread } from '../app/comments-api.js';
import { timeAgo } from '../files/relative-time.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { copyText } from '../ui/copy-text.js';
import { openMenuAt } from '../ui/Menu.js';
import { CommentBody, ResolvedMark } from './CommentMessage.js';

/** A thread in a list. One that is resolved is faded and says so. */
export function CommentItem({
  thread,
  note,
  isActive = false,
  isUnread,
  onClick,
}: {
  thread: Thread;
  /** What it is about, where the list has threads about different things. */
  note?: string;
  isActive?: boolean;
  isUnread: boolean;
  onClick: () => void;
}) {
  const [first, ...replies] = thread.comments;
  const { author, createdAt } = first!;
  const classes = ['comment-item'];
  if (isActive) classes.push('is-active');
  if (thread.resolved) classes.push('is-resolved');
  else if (isUnread) classes.push('is-unread');
  return (
    <button
      className={classes.join(' ')}
      type="button"
      onClick={onClick}
      onContextMenu={(event) => {
        event.preventDefault();
        const copy = () => void copyText(first!.body, { done: 'Comment copied' });
        openMenuAt(event.clientX, event.clientY, [
          { label: 'Open', run: onClick },
          { label: 'Copy text', run: copy },
        ]);
      }}
    >
      <Avatar name={author.name} color={personColor(author.id)} />
      <div>
        <span className="who">
          {author.name}
          <span className="when">{timeAgo(createdAt)}</span>
          {thread.resolved && <ResolvedMark />}
        </span>
        {note && <div className="note">{note}</div>}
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
}
