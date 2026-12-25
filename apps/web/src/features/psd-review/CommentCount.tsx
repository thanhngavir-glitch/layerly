import { navigate } from '../../app/router.js';
import { Icon } from '../../ui/Icon.js';
import { commentsPath, type PsdFile } from '../psd-library/library.js';
import './count.css';

/** How many threads are waiting. When all are resolved it says so quietly. */
export function CommentCount({ open, resolved = 0 }: { open: number; resolved?: number }) {
  if (open === 0 && resolved === 0) return null;
  return (
    <span className={`comment-count${open === 0 ? ' is-resolved' : ''}`}>
      <Icon name={open > 0 ? 'message-circle' : 'check'} />
      {open > 0 ? `${open} unresolved` : `${resolved} resolved`}
    </span>
  );
}

/** The same on the card of a file, where it leads to the comments. */
export function CommentsChip({ psd }: { psd: PsdFile }) {
  if (psd.openComments === 0) return null;
  return (
    <button
      className="sync-chip"
      type="button"
      data-tip="Show comments"
      onClick={(event) => {
        event.stopPropagation();
        navigate(commentsPath(psd.id));
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <CommentCount open={psd.openComments} />
    </button>
  );
}
