import { formatKeys, isMac } from '@design-studio/editor-engine';
import type { ReactNode } from 'react';
import { NO_NEW_COMMENTS, useMay } from '../../app/roles.js';
import { CommentItem } from '../../editor/CommentItem.js';
import { COMMENT_STATES } from '../../editor/CommentList.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu } from '../../ui/Menu.js';
import { noteOf, type ShownThread } from './shown-threads.js';
import type { Comments } from './use-comments.js';

const TITLES = { all: 'All comments', open: 'Unresolved', resolved: 'Resolved' };

/** The threads next to a picture, and how one starts another. */
export function CommentsPanel({
  comments,
  shown,
  emptyText,
  hint,
  pins,
  onOpen,
  onWrite,
}: {
  comments: Comments;
  shown: readonly ShownThread[];
  emptyText: string;
  /** How to pin a comment here. */
  hint: ReactNode;
  /** Whether they are hidden, where that can be changed. */
  pins?: { areHidden: boolean; onToggle: () => void };
  onOpen: (threadId: string) => void;
  /** Starts a comment about the whole picture. */
  onWrite?: () => void;
}) {
  const mayStart = useMay('startComments');
  const { content, failure, filter, setFilter, openId, isUnread } = comments;
  const listed = shown.filter(
    ({ thread }) => filter === 'all' || thread.resolved === (filter === 'resolved'),
  );
  const empty = {
    all: emptyText,
    open: 'No unresolved comments.',
    resolved: 'No resolved comments.',
  }[filter];
  const toggleLabel = pins?.areHidden ? 'Show pins' : 'Hide pins';
  return (
    <>
      <div className="rp__body">
        <div className="ps__head">
          <span className="ps__title">{TITLES[filter]}</span>
          {pins && (
            <button
              className="icon-btn"
              type="button"
              aria-label={toggleLabel}
              data-tip={toggleLabel}
              data-keys={formatKeys('⇧C', isMac())}
              onClick={pins.onToggle}
            >
              <Icon name={pins.areHidden ? 'eye-off' : 'eye'} />
            </button>
          )}
          <button
            className="icon-btn"
            type="button"
            aria-label="Filter comments"
            aria-haspopup="menu"
            aria-pressed={filter !== 'all'}
            onClick={(event) =>
              toggleMenu(
                event.currentTarget,
                COMMENT_STATES.map(([value, label]) => ({
                  label,
                  checked: filter === value,
                  run: () => setFilter(value),
                })),
                { placement: 'bottom-end' },
              )
            }
          >
            <Icon name="filter" />
          </button>
        </div>
        {failure && (
          <p className="ps__hint" role="alert">
            {failure}{' '}
            <button className="btn btn--secondary" type="button" onClick={comments.load}>
              Try again
            </button>
          </p>
        )}
        {!content && !failure && <p className="ps__hint">Loading comments…</p>}
        {content && listed.length === 0 && <p className="ps__hint">{empty}</p>}
        {listed.length > 0 && (
          <div className="comment-list">
            {listed.map((each) => (
              <CommentItem
                key={each.thread.id}
                thread={each.thread}
                note={noteOf(each)}
                isActive={each.thread.id === openId}
                isUnread={isUnread(each.thread)}
                onClick={() => onOpen(each.thread.id)}
              />
            ))}
          </div>
        )}
      </div>
      <div className="review-foot">
        <p>{mayStart ? hint : NO_NEW_COMMENTS}</p>
        {mayStart && onWrite && (
          <button className="btn btn--secondary btn--md" type="button" onClick={onWrite}>
            <Icon name="message-circle" />
            Add a general comment
          </button>
        )}
      </div>
    </>
  );
}
