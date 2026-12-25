import { useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { Dialog } from '../../ui/Dialog.js';
import { showToast } from '../../ui/Toast.js';
import { deleteFile, deleteFolder, restoreFile, restoreFolder } from './library.js';

/** Asks first, and offers a way back afterwards. */
export function DeleteDialog({
  kind,
  item,
  onClose,
  onDeleted,
}: {
  kind: 'file' | 'folder';
  item: { id: string; name: string };
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const [isBusy, setBusy] = useState(false);
  const isFolder = kind === 'folder';
  const undo = () => {
    (isFolder ? restoreFolder : restoreFile)(item.id).then(
      () => showToast(`“${item.name}” is back`),
      (error) => showToast(errorMessage(error)),
    );
  };
  const remove = async () => {
    setBusy(true);
    try {
      await (isFolder ? deleteFolder : deleteFile)(item.id);
      onClose();
      showToast(`“${item.name}” deleted`, { label: 'Undo', run: undo });
      onDeleted?.();
    } catch (error) {
      setBusy(false);
      showToast(errorMessage(error));
    }
  };
  return (
    <Dialog
      title={`Delete ${kind}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--danger btn--md"
            type="button"
            disabled={isBusy}
            onClick={() => void remove()}
          >
            Delete
          </button>
        </>
      }
    >
      “{item.name}” {isFolder && 'and every file in it '}will be removed from the library for
      everyone. You can undo this right afterwards.
    </Dialog>
  );
}

export function NewFolderDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [failure, setFailure] = useState<string>();
  const [isBusy, setBusy] = useState(false);
  const create = async () => {
    if (!name.trim()) return setFailure('Enter a name.');
    setBusy(true);
    try {
      await onCreate(name.trim());
    } catch (error) {
      setBusy(false);
      setFailure(errorMessage(error));
    }
  };
  return (
    <Dialog
      title="Create new folder"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary btn--md"
            type="button"
            disabled={isBusy}
            onClick={() => void create()}
          >
            Create folder
          </button>
        </>
      }
    >
      <label className="dlg-label" htmlFor="psd-folder-name">
        Folder name
      </label>
      <input
        className="input"
        id="psd-folder-name"
        autoComplete="off"
        autoFocus
        maxLength={200}
        value={name}
        aria-invalid={failure ? true : undefined}
        aria-describedby={failure ? 'psd-folder-error' : undefined}
        onChange={(event) => {
          setName(event.target.value);
          setFailure(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void create();
        }}
      />
      {failure && (
        <div className="form-error" id="psd-folder-error" role="alert">
          {failure}
        </div>
      )}
    </Dialog>
  );
}
