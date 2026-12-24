import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../app/api.js';
import type { CommentRecord, CommentThread } from '../app/comments-api.js';
import { copyLink, filePath } from '../app/links.js';
import { useAppStore } from '../app/store.js';
import { timeAgo } from '../files/relative-time.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Dialog } from '../ui/Dialog.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { place } from '../ui/placement.js';
import { showToast } from '../ui/Toast.js';
import { useSignal } from '../ui/use-signal.js';
import { CommentField } from './CommentField.js';
import { splitMentions } from './mentions.js';
import type { EditorSession } from './session.js';

const PIN_SIZE = 28;
/** Where the window goes when its pin is not on any page. */
const FALLBACK = { left: 80, top: 80 };

type Removal = { label: string; text: string; run: () => Promise<void> };
type CommentWindowProps = {
  session: EditorSession;
  /** Missing while the first comment is being written. */
  thread?: CommentThread;
  /** Where the pin is on the canvas. */
  at?: { left: number; top: number };
};

export function CommentBody({ comment }: { comment: CommentRecord }) {
  return splitMentions(comment.body, comment.mentions).map(({ text, person }, index) =>
    person ? (
      <span key={index} className="mention">
        {text}
      </span>
    ) : (
      text
    ),
  );
}

/** Runs a change and tells when it did not work. */
export async function attempt(change: () => Promise<void>): Promise<boolean> {
  try {
    await change();
    return true;
  } catch (error) {
    showToast(errorMessage(error));
    return false;
  }
}

export function CommentWindow({ session, thread, at = FALLBACK }: CommentWindowProps) {
  const { comments } = session;
  const user = useAppStore((state) => state.user)!;
  const people = useSignal(comments.people).filter(({ id }) => id !== user.id);
  const element = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string>();
  const [removal, setRemoval] = useState<Removal>();
  const draftKey = thread?.id ?? 'new';

  useLayoutEffect(() => {
    const canvas = session.canvas!.getBoundingClientRect();
    const left = canvas.left + at.left;
    const bottom = canvas.top + at.top;
    const anchor = { left, right: left + PIN_SIZE, top: bottom - PIN_SIZE, bottom };
    place(element.current!, anchor, 'right-start', 8);
  });
  const count = thread?.comments.length ?? 0;
  useEffect(() => {
    const { current } = messages;
    if (current) current.scrollTop = current.scrollHeight;
  }, [count]);

  const isAllowed = (comment: CommentRecord) => user.isAdmin || comment.author.id === user.id;
  const setResolved = (resolved: boolean) => {
    const { id } = thread!;
    void attempt(async () => {
      await comments.resolve(id, resolved);
      if (!resolved) return;
      comments.close();
      session.focusCanvas();
      showToast('Thread resolved', {
        label: 'Undo',
        run: () => void attempt(() => comments.resolve(id, false)),
      });
    });
  };
  const threadItems = (): MenuItem[] => [
    { label: 'Copy link', run: () => copyLink(filePath(comments.fileId, thread!.id)) },
    'separator',
    {
      label: 'Delete thread…',
      danger: true,
      disabled: !thread!.comments.every(isAllowed),
      run: () =>
        setRemoval({
          label: 'Delete thread',
          text: 'The comment and all its replies will be deleted for everyone.',
          run: () => comments.removeThread(thread!.id),
        }),
    },
  ];
  const messageItems = (comment: CommentRecord): MenuItem[] => [
    { label: 'Edit', run: () => setEditing(comment.id) },
    {
      label: 'Delete…',
      danger: true,
      run: () =>
        setRemoval({
          label: 'Delete comment',
          text: 'This comment will be deleted for everyone.',
          run: () => comments.removeComment(thread!.id, comment.id),
        }),
    },
  ];
  const message = (comment: CommentRecord) => {
    const { id, author, body, createdAt, editedAt } = comment;
    const isEditing = editing === id;
    const hasMore = isAllowed(comment) && !isEditing;
    return (
      <article key={id} className={`thread__msg${hasMore ? ' has-more' : ''}`} aria-label={`${author.name} wrote`}>
        <Avatar name={author.name} color={personColor(author.id)} />
        <div>
          <span className="who">
            {author.name}
            <span className="when">
              {timeAgo(createdAt)}
              {editedAt && ' · edited'}
            </span>
          </span>
          {isEditing ? (
            <CommentField
              label="Edit comment"
              initial={body}
              people={people}
              onSend={async (text) => {
                const isSaved = await attempt(() => comments.edit(thread!.id, id, text));
                if (isSaved) setEditing(undefined);
                return isSaved;
              }}
              onEscape={() => setEditing(undefined)}
            />
          ) : (
            <div className="thread__text">
              <CommentBody comment={comment} />
            </div>
          )}
        </div>
        {hasMore && (
          <button
            className="icon-btn"
            type="button"
            aria-label="Comment options"
            aria-haspopup="menu"
            onClick={(event) =>
              toggleMenu(event.currentTarget, messageItems(comment), {
                placement: 'bottom-end',
                compact: true,
              })
            }
          >
            <Icon name="ellipsis" />
          </button>
        )}
      </article>
    );
  };

  const close = () => {
    comments.close();
    session.focusCanvas();
  };
  return createPortal(
    <>
      <div
        ref={element}
        className="popover thread"
        role="dialog"
        aria-label={thread ? 'Comment thread' : 'New comment'}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          close();
        }}
      >
        <div className="popover__head">
          <span className="title">{thread ? 'Comment' : 'New comment'}</span>
          {thread && (
            <>
              <button
                className="icon-btn"
                type="button"
                aria-label={thread.resolved ? 'Reopen thread' : 'Resolve thread'}
                aria-pressed={thread.resolved}
                data-tip={thread.resolved ? 'Reopen' : 'Resolve'}
                onClick={() => setResolved(!thread.resolved)}
              >
                <Icon name="check" />
              </button>
              <button
                className="icon-btn"
                type="button"
                aria-label="More"
                aria-haspopup="menu"
                onClick={(event) =>
                  toggleMenu(event.currentTarget, threadItems(), {
                    placement: 'bottom-end',
                    compact: true,
                  })
                }
              >
                <Icon name="ellipsis" />
              </button>
            </>
          )}
          <button className="icon-btn" type="button" aria-label="Close" onClick={close}>
            <Icon name="x" />
          </button>
        </div>
        {thread && (
          <div ref={messages} className="thread__msgs">
            {comments.isLayerDeleted(thread) && (
              <p className="thread__note">The layer this was pinned to was deleted.</p>
            )}
            {thread.comments.map(message)}
          </div>
        )}
        <CommentField
          label={thread ? 'Reply' : 'Add a comment'}
          placeholder={
            thread ? 'Reply, @mention someone' : 'Add a comment, @mention someone'
          }
          initial={comments.drafts.get(draftKey) ?? ''}
          people={people}
          onChange={(text) => comments.drafts.set(draftKey, text)}
          onSend={(text) =>
            attempt(async () => {
              await comments.send(text);
              comments.drafts.delete(draftKey);
            })
          }
        />
      </div>
      {removal && (
        <Dialog
          title={removal.label}
          onClose={() => setRemoval(undefined)}
          footer={
            <>
              <button
                className="btn btn--secondary btn--md"
                type="button"
                onClick={() => setRemoval(undefined)}
              >
                Cancel
              </button>
              <button
                className="btn btn--danger btn--md"
                type="button"
                onClick={() => {
                  setRemoval(undefined);
                  void attempt(removal.run);
                }}
              >
                Delete
              </button>
            </>
          }
        >
          {removal.text} This cannot be undone.
        </Dialog>
      )}
    </>,
    document.body,
  );
}
