import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CommentThread } from '../app/comments-api.js';
import { copyLink, filePath } from '../app/links.js';
import { useAppStore } from '../app/store.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { place } from '../ui/placement.js';
import { showToast } from '../ui/Toast.js';
import { useSignal } from '../ui/use-signal.js';
import { CommentField } from './CommentField.js';
import {
  attempt,
  CommentMessage,
  RemovalDialog,
  threadRemoval,
  useMayDelete,
  type Removal,
} from './CommentMessage.js';
import type { EditorSession } from './session.js';

const PIN_SIZE = 28;
/** Where the window goes when its pin is not on any page. */
const FALLBACK = { left: 80, top: 80 };

type CommentWindowProps = {
  session: EditorSession;
  /** Missing while the first comment is being written. */
  thread?: CommentThread;
  /** Where the pin is on the canvas. */
  at?: { left: number; top: number };
};

export function CommentWindow({ session, thread, at = FALLBACK }: CommentWindowProps) {
  const { comments } = session;
  const user = useAppStore((state) => state.user)!;
  const people = useSignal(comments.people).filter(({ id }) => id !== user.id);
  const element = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const mayDelete = useMayDelete();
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
      disabled: !thread!.comments.every(mayDelete),
      run: () => setRemoval(threadRemoval(() => comments.removeThread(thread!.id))),
    },
  ];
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
            {thread.comments.map((comment) => (
              <CommentMessage
                key={comment.id}
                comment={comment}
                people={people}
                onEdit={(text) => comments.edit(thread.id, comment.id, text)}
                onRemove={() => comments.removeComment(thread.id, comment.id)}
              />
            ))}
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
      {removal && <RemovalDialog removal={removal} onClose={() => setRemoval(undefined)} />}
    </>,
    document.body,
  );
}
