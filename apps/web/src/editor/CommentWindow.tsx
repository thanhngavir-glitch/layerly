import type { CommentThread } from '../app/comments-api.js';
import { filePath } from '../app/links.js';
import { useSignal } from '../ui/use-signal.js';
import type { EditorSession } from './session.js';
import { pinAnchor, ThreadWindow } from './ThreadWindow.js';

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
  const people = useSignal(comments.people);
  return (
    <ThreadWindow
      thread={thread}
      note={
        thread && comments.isLayerDeleted(thread)
          ? 'The layer this was pinned to was deleted.'
          : undefined
      }
      anchor={() => pinAnchor(session.canvas!, at)}
      people={people}
      drafts={comments.drafts}
      draftKey={thread?.id ?? 'new'}
      path={thread && filePath(comments.fileId, thread.id)}
      actions={comments}
      onSend={(text) => comments.send(text)}
      onClose={() => {
        comments.close();
        session.focusCanvas();
      }}
    />
  );
}
