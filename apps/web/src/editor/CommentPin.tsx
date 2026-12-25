import type { CSSProperties } from 'react';
import type { Thread } from '../app/comments-api.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Icon } from '../ui/Icon.js';

/** Marks the place a thread is about. One that is resolved is faded and stays below the others. */
export function CommentPin({
  thread,
  style,
  isOpen,
  mark,
  onClick,
}: {
  thread: Thread;
  style: CSSProperties;
  isOpen: boolean;
  /** Says quietly what else it is about than the other pins. */
  mark?: string;
  onClick: () => void;
}) {
  const { author } = thread.comments[0]!;
  const classes = ['pin'];
  if (thread.resolved) classes.push('is-resolved');
  if (isOpen) classes.push('is-active');
  return (
    <button
      className={classes.join(' ')}
      type="button"
      style={style}
      aria-label={[`Comment by ${author.name}`, mark, thread.resolved && 'resolved']
        .filter(Boolean)
        .join(', ')}
      aria-expanded={isOpen}
      data-thread={thread.id}
      onClick={onClick}
    >
      <Avatar name={author.name} color={personColor(author.id)} />
      {thread.resolved ? (
        <span className="done">
          <Icon name="check" />
        </span>
      ) : (
        thread.comments.length > 1 && <span className="count">{thread.comments.length}</span>
      )}
      {mark && <span className="mark">{mark}</span>}
    </button>
  );
}
