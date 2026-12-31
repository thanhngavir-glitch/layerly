import { useState } from 'react';
import { errorMessage } from '../app/api.js';
import type { CommentRecord, PersonRef } from '../app/comments-api.js';
import { useMay } from '../app/roles.js';
import { useAppStore } from '../app/store.js';
import { timeAgo } from '../files/relative-time.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Dialog } from '../ui/Dialog.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { showToast } from '../ui/Toast.js';
import { CommentField } from './CommentField.js';
import { splitMentions } from './mentions.js';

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

/** What is still to do comes first. Otherwise the order stays. */
export function openFirst<T extends { resolved: boolean }>(threads: readonly T[]): T[] {
  return [...threads].sort((a, b) => Number(a.resolved) - Number(b.resolved));
}

export function ResolvedMark() {
  return (
    <span className="resolved-mark">
      <Icon name="check" />
      Resolved
    </span>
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

/** Whether the signed-in person may delete what is given, because it is theirs or by their role. */
export function useMayDelete(): (comment: CommentRecord) => boolean {
  const userId = useAppStore((state) => state.user?.id);
  const mayDeleteAny = useMay('deleteAnyComment');
  return ({ author }) => mayDeleteAny || author.id === userId;
}

export type Removal = { label: string; text: string; run: () => Promise<void> };
export const threadRemoval = (run: () => Promise<void>): Removal => ({
  ...{ label: 'Delete thread', run },
  text: 'The comment and all its replies will be deleted for everyone.',
});

/** Asks before something is gone for everyone. */
export function RemovalDialog({ removal, onClose }: { removal: Removal; onClose: () => void }) {
  return (
    <Dialog
      title={removal.label}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--danger btn--md"
            type="button"
            onClick={() => {
              onClose();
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
  );
}

/** What one person wrote in a thread. Whoever may change it finds that in its menu. */
export function CommentMessage({
  comment,
  people,
  onEdit,
  onRemove,
}: {
  comment: CommentRecord;
  /** Who can be named in it. */
  people: readonly PersonRef[];
  onEdit: (text: string) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const { author, body, createdAt, editedAt } = comment;
  const userId = useAppStore((state) => state.user?.id);
  const mayEdit = useMay('editAnyComment') || author.id === userId;
  const mayDelete = useMayDelete()(comment);
  const [isEditing, setEditing] = useState(false);
  const [removal, setRemoval] = useState<Removal>();
  const items: MenuItem[] = [
    ...(mayEdit ? [{ label: 'Edit', run: () => setEditing(true) }] : []),
    {
      label: 'Delete…',
      danger: true,
      disabled: !mayDelete,
      run: () =>
        setRemoval({
          ...{ label: 'Delete comment', run: onRemove },
          text: 'This comment will be deleted for everyone.',
        }),
    },
  ];
  const hasMore = (mayEdit || mayDelete) && !isEditing;
  return (
    <article
      className={`thread__msg${hasMore ? ' has-more' : ''}`}
      aria-label={`${author.name} wrote`}
    >
      <Avatar name={author.name} color={personColor(author.id)} />
      <div>
        <span className="who can-mark">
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
              const isSaved = await attempt(() => onEdit(text));
              if (isSaved) setEditing(false);
              return isSaved;
            }}
            onEscape={() => setEditing(false)}
          />
        ) : (
          <div className="thread__text can-mark">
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
            toggleMenu(event.currentTarget, items, { placement: 'bottom-end', compact: true })
          }
        >
          <Icon name="ellipsis" />
        </button>
      )}
      {removal && <RemovalDialog removal={removal} onClose={() => setRemoval(undefined)} />}
    </article>
  );
}
