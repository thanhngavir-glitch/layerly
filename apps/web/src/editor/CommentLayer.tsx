import { useLayoutEffect } from 'react';
import type { CommentThread } from '../app/comments-api.js';
import { useAppStore } from '../app/store.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { useSignal } from '../ui/use-signal.js';
import { CommentWindow } from './CommentWindow.js';
import type { EditorSession } from './session.js';

/** The pins of the comments above the canvas, and the window of the one that is open. */
export function CommentLayer({ session }: { session: EditorSession }) {
  const { showComments } = useSignal(session.controller.settings);
  const isActive = useSignal(session.controller.tool) === 'comment';
  useLayoutEffect(() => {
    const { classList } = document.body;
    classList.toggle('mode-comment', isActive);
    classList.toggle('show-comments', showComments);
    return () => classList.remove('mode-comment', 'show-comments');
  }, [isActive, showComments]);
  return isActive || showComments ? <Pins session={session} /> : null;
}

function Pins({ session }: { session: EditorSession }) {
  const { comments, controller } = session;
  const user = useAppStore((state) => state.user)!;
  const threads = useSignal(comments.threads);
  const opened = useSignal(comments.opened);
  useSignal(comments.filter);
  useSignal(controller.camera);
  useSignal(controller.revision);

  const openId = opened && 'threadId' in opened ? opened.threadId : undefined;
  const draft = opened && 'place' in opened ? opened.place : undefined;
  const styleOf = (place: Parameters<typeof comments.positionOf>[0]) => {
    const at = comments.positionOf(place);
    if (!at) return undefined;
    const { x, y } = controller.camera.worldToScreen(at);
    return { left: x, top: y };
  };
  const pin = (thread: CommentThread) => {
    const style = styleOf(thread);
    if (!style || !(comments.isListed(thread) || thread.id === openId)) return null;
    const { author } = thread.comments[0]!;
    const classes = ['pin'];
    if (thread.resolved) classes.push('is-resolved');
    if (thread.id === openId) classes.push('is-active');
    return (
      <button
        key={thread.id}
        className={classes.join(' ')}
        type="button"
        style={style}
        aria-label={`Comment by ${author.name}`}
        aria-expanded={thread.id === openId}
        data-thread={thread.id}
        onClick={() => (thread.id === openId ? comments.close() : comments.show(thread.id))}
      >
        <Avatar name={author.name} color={personColor(author.id)} />
        {thread.comments.length > 1 && <span className="count">{thread.comments.length}</span>}
      </button>
    );
  };
  return (
    <>
      <div className="overlay" style={{ zIndex: 12 }} role="group" aria-label="Comment pins">
        {threads.map(pin)}
        {draft && (
          <span className="pin is-new is-active" style={styleOf(draft)}>
            <Avatar name={user.name} color={personColor(user.id)} />
          </span>
        )}
      </div>
      {opened && (
        <CommentWindow
          key={openId ?? 'new'}
          session={session}
          thread={threads.find(({ id }) => id === openId)}
          at={styleOf(draft ?? threads.find(({ id }) => id === openId)!)}
        />
      )}
    </>
  );
}
