import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PersonRef, Thread } from '../app/comments-api.js';
import { copyLink } from '../app/links.js';
import { useAppStore } from '../app/store.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { place, type Anchor, type Placement } from '../ui/placement.js';
import { showToast } from '../ui/Toast.js';
import { CommentField } from './CommentField.js';
import {
  attempt,
  CommentMessage,
  RemovalDialog,
  threadRemoval,
  useMayDelete,
  type Removal,
} from './CommentMessage.js';

const PIN_SIZE = 28;

/** Where a pin is on the page, from the place it points at. */
export function pinAnchor(canvas: Element, at: { left: number; top: number }): Anchor {
  const { left: x, top: y } = canvas.getBoundingClientRect();
  const left = x + at.left;
  const bottom = y + at.top;
  return { left, right: left + PIN_SIZE, top: bottom - PIN_SIZE, bottom };
}

/** Whether there is text in the window that is not sent yet. */
export const isWriting = (): boolean =>
  [...document.querySelectorAll<HTMLTextAreaElement>('.thread textarea')].some(
    ({ value }) => value.trim() !== '',
  );

/** What people do with a thread. Whoever keeps the threads shows the change. */
export type ThreadActions = {
  edit(threadId: string, commentId: string, text: string): Promise<void>;
  removeComment(threadId: string, commentId: string): Promise<void>;
  resolve(threadId: string, resolved: boolean): Promise<void>;
  removeThread(threadId: string): Promise<void>;
};
type ThreadWindowProps = {
  /** Missing while the first comment is being written. */
  thread?: Thread;
  /** What it is about, where that is not to be seen. */
  note?: string;
  /** Next to what the window is, in the measures of the page. */
  anchor: () => Anchor;
  placement?: Placement;
  /** Who can be named. */
  people: readonly PersonRef[];
  /** What was written before and not sent, for each thread. */
  drafts: Map<string, string>;
  draftKey: string;
  /** The address of the thread. */
  path?: string;
  actions: ThreadActions;
  onSend: (text: string) => Promise<void>;
  onClose: () => void;
};

/** Floats next to a pin: what people wrote, and where one answers. */
export function ThreadWindow(props: ThreadWindowProps) {
  const { thread, note, anchor, placement = 'right-start', drafts, draftKey } = props;
  const { path, actions, onSend, onClose } = props;
  const userId = useAppStore((state) => state.user?.id);
  const people = props.people.filter(({ id }) => id !== userId);
  const element = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const mayDelete = useMayDelete();
  const [removal, setRemoval] = useState<Removal>();

  useLayoutEffect(() => place(element.current!, anchor(), placement, 8));
  const count = thread?.comments.length ?? 0;
  useEffect(() => {
    const { current } = messages;
    if (current) current.scrollTop = current.scrollHeight;
  }, [count]);

  const setResolved = ({ id }: Thread, resolved: boolean) =>
    void attempt(async () => {
      await actions.resolve(id, resolved);
      if (!resolved) return;
      onClose();
      showToast('Thread resolved', {
        label: 'Undo',
        run: () => void attempt(() => actions.resolve(id, false)),
      });
    });
  const itemsOf = ({ id, comments }: Thread): MenuItem[] => [
    { label: 'Copy link', run: () => copyLink(path!) },
    'separator',
    {
      label: 'Delete thread…',
      danger: true,
      disabled: !comments.every(mayDelete),
      run: () => setRemoval(threadRemoval(() => actions.removeThread(id))),
    },
  ];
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
          onClose();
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
                onClick={() => setResolved(thread, !thread.resolved)}
              >
                <Icon name="check" />
              </button>
              <button
                className="icon-btn"
                type="button"
                aria-label="More"
                aria-haspopup="menu"
                onClick={(event) =>
                  toggleMenu(event.currentTarget, itemsOf(thread), {
                    placement: 'bottom-end',
                    compact: true,
                  })
                }
              >
                <Icon name="ellipsis" />
              </button>
            </>
          )}
          <button className="icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        {!thread && note && <p className="thread__note can-mark">{note}</p>}
        {thread && (
          <div ref={messages} className="thread__msgs">
            {note && <p className="thread__note can-mark">{note}</p>}
            {thread.comments.map((comment) => (
              <CommentMessage
                key={comment.id}
                comment={comment}
                people={people}
                onEdit={(text) => actions.edit(thread.id, comment.id, text)}
                onRemove={() => actions.removeComment(thread.id, comment.id)}
              />
            ))}
          </div>
        )}
        <CommentField
          label={thread ? 'Reply' : 'Add a comment'}
          placeholder={thread ? 'Reply, @mention someone' : 'Add a comment, @mention someone'}
          initial={drafts.get(draftKey) ?? ''}
          people={people}
          onChange={(text) => drafts.set(draftKey, text)}
          onSend={(text) =>
            attempt(async () => {
              await onSend(text);
              drafts.delete(draftKey);
            })
          }
        />
      </div>
      {removal && <RemovalDialog removal={removal} onClose={() => setRemoval(undefined)} />}
    </>,
    document.body,
  );
}
