import { useEffect, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { uploadBlob } from '../../app/blobs.js';
import { useAppStore } from '../../app/store.js';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import { linkUploaded } from '../psd-sync/link-actions.js';
import { addFile, counted, formatBytes, openFolder, type OnConflict } from './library.js';
import { Uploads, type Upload } from './uploads.js';

export const uploads = new Uploads({
  ...{ store: uploadBlob, add: addFile, open: openFolder },
  added: (psd, handle, hash) =>
    void linkUploaded(psd, handle, hash).catch((error) => showToast(errorMessage(error))),
});

/** Shows what is being uploaded, on every page. The app renders it once. */
export function UploadHost() {
  const list = useSignal(uploads);
  const user = useAppStore((state) => state.user);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (uploads.isActive) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => {
    if (user) return;
    uploads.cancelAll();
    uploads.clear();
  }, [user]);
  if (!user || list.length === 0) return null;
  const conflicts = list.filter(({ status }) => status === 'conflict');
  return (
    <>
      <UploadPanel list={list} />
      {conflicts[0] && (
        <ConflictDialog key={conflicts[0].id} upload={conflicts[0]} others={conflicts.length - 1} />
      )}
    </>
  );
}

function titleOf(list: readonly Upload[]): string {
  const count = (status: Upload['status']) =>
    list.filter((upload) => upload.status === status).length;
  if (uploads.isActive) {
    const open = list.length - count('cancelled') - count('failed');
    return `Uploading ${count('done')} of ${counted(open, 'file')}`;
  }
  if (count('failed')) return `${counted(count('failed'), 'file')} not uploaded`;
  if (count('done')) return `${counted(count('done'), 'file')} uploaded`;
  return 'Upload cancelled';
}

function UploadPanel({ list }: { list: readonly Upload[] }) {
  const [isOpen, setOpen] = useState(true);
  return (
    <section className="psd-uploads" aria-label="Uploads">
      <div className="psd-uploads__head">
        <span className="title" role="status">
          {titleOf(list)}
        </span>
        <button
          className="icon-btn"
          type="button"
          aria-label={isOpen ? 'Collapse uploads' : 'Expand uploads'}
          aria-expanded={isOpen}
          onClick={() => setOpen(!isOpen)}
        >
          <Icon name="chevron-down" />
        </button>
        {!uploads.isActive && (
          <button
            className="icon-btn"
            type="button"
            aria-label="Close uploads"
            onClick={() => uploads.clear()}
          >
            <Icon name="x" />
          </button>
        )}
      </div>
      {isOpen && (
        <ul className="psd-uploads__list">
          {list.map((upload) => (
            <UploadRow key={upload.id} upload={upload} />
          ))}
        </ul>
      )}
    </section>
  );
}

function stateOf({ status, progress, file, error }: Upload): string {
  const size = formatBytes(file.size);
  if (status === 'waiting') return `Waiting · ${size}`;
  if (status === 'uploading')
    return progress > 0 ? `${Math.floor(progress * 100)}% of ${size}` : `Preparing · ${size}`;
  if (status === 'conflict') return 'The name is already in use';
  if (status === 'failed') return error ?? 'Not uploaded';
  return status === 'done' ? `Uploaded · ${size}` : 'Cancelled';
}

function UploadRow({ upload }: { upload: Upload }) {
  const { id, file, status, progress } = upload;
  const canRetry = status === 'failed' || status === 'cancelled';
  return (
    <li className={`psd-upload is-${status}`} aria-label={file.name}>
      <div className="psd-upload__text">
        <span className="psd-upload__name">{file.name}</span>
        <span className="psd-upload__state">{stateOf(upload)}</span>
        {status === 'uploading' && (
          <div
            className="progress"
            role="progressbar"
            aria-label={`Upload of ${file.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor(progress * 100)}
          >
            <div style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </div>
      {canRetry && (
        <button
          className="icon-btn"
          type="button"
          aria-label={`Upload ${file.name} again`}
          data-tip="Try again"
          onClick={() => uploads.retry(id)}
        >
          <Icon name="rotate-cw" />
        </button>
      )}
      {!canRetry && status !== 'done' && (
        <button
          className="icon-btn"
          type="button"
          aria-label={`Cancel ${file.name}`}
          data-tip="Cancel"
          onClick={() => uploads.cancel(id)}
        >
          <Icon name="x" />
        </button>
      )}
    </li>
  );
}

function ConflictDialog({ upload, others }: { upload: Upload; others: number }) {
  const [forAll, setForAll] = useState(false);
  const answer = (choice: OnConflict | 'skip') => uploads.resolve(upload.id, choice, forAll);
  return (
    <Dialog
      title="This file already exists"
      onClose={() => uploads.resolve(upload.id, 'skip')}
      footer={
        <>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            onClick={() => answer('skip')}
          >
            Skip
          </button>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            onClick={() => answer('keep-both')}
          >
            Keep both
          </button>
          <button
            className="btn btn--primary btn--md"
            type="button"
            onClick={() => answer('replace')}
          >
            Replace
          </button>
        </>
      }
    >
      <p className="dlg-text">
        There already is a file called “{upload.file.name}” in this folder. Replacing it changes it
        for everyone. Links to it keep working, and the file of now stays in its versions.
      </p>
      {others > 0 && (
        <label className="check">
          <input
            type="checkbox"
            checked={forAll}
            onChange={(event) => setForAll(event.target.checked)}
          />
          Do the same for {counted(others, 'other file')}
        </label>
      )}
    </Dialog>
  );
}
