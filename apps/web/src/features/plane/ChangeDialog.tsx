import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { Dialog } from '../../ui/Dialog.js';
import { showToast } from '../../ui/Toast.js';
import type { PsdFile } from '../psd-library/library.js';
import { ChangeLine } from './ChangeLine.js';
import type { Comparison, PlaneLink, PlaneLinks } from './plane-links.js';
import { useComparison } from './use-comparison.js';

const LONGEST_NOTE = 2000;
/** Plane takes no more in one comment. */
const MOST_SENT = 50;

/** Everything is filled in already, so that one press tells whoever does the tasks. */
export function ChangeDialog({
  links,
  waiting,
  file,
  onClose,
}: {
  links: PlaneLinks;
  /** The tasks that were not told yet. */
  waiting: readonly PlaneLink[];
  /** The newest version. */
  file: PsdFile;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const [found, setFound] = useState<Record<string, Comparison | undefined>>({});
  const [isSending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const ids = { form: useId(), note: useId() };
  // Not `autoFocus`: the dialog could then not tell where the focus was before it opened.
  useEffect(() => input.current?.focus(), []);

  const text = note.trim();
  const isLoaded = waiting.every(({ code }) => found[code]);
  const sendable = waiting.filter(({ code }) => text || found[code]?.changes.length);
  const send = async () => {
    if (isSending || !isLoaded || sendable.length === 0) return;
    setSending(true);
    setError(undefined);
    try {
      for (const { code } of sendable)
        await links.tell(code, { toVersion: found[code]!.toVersion, note: text });
      showToast('Sent to Plane');
      onClose();
    } catch (error) {
      setError(errorMessage(error));
      setSending(false);
    }
  };
  return (
    <Dialog
      title="Tell the developer what changed"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary btn--md"
            type="submit"
            form={ids.form}
            disabled={isSending || !isLoaded || sendable.length === 0}
          >
            {isSending ? 'Sending…' : 'Send to Plane'}
          </button>
        </>
      }
    >
      <form
        id={ids.form}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {waiting.map((link) => (
          <TaskChanges
            key={link.code}
            link={link}
            file={file}
            onFound={(comparison) => setFound((all) => ({ ...all, [link.code]: comparison }))}
          />
        ))}
        <div className="form-row">
          <label htmlFor={ids.note}>What should the developer know?</label>
          <input
            ref={input}
            className="input"
            id={ids.note}
            placeholder="Optional"
            autoComplete="off"
            maxLength={LONGEST_NOTE}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </form>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function TaskChanges({
  link: { code, key, name, work },
  file,
  onFound,
}: {
  link: PlaneLink;
  file: PsdFile;
  onFound: (comparison: Comparison | undefined) => void;
}) {
  const { comparison, error } = useComparison(file, code);
  useEffect(() => onFound(comparison), [comparison]);
  const tells = work?.tells ?? [];
  return (
    <section className="task-changes" aria-label={key}>
      <p>
        <b>{key}</b> {name}
      </p>
      <p className="dlg-hint">
        {tells.length > 0
          ? `${tells.join(', ')} will be told.`
          : 'Nobody else does this task, so nobody is told. The comment is written anyway.'}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {!comparison && !error && <p className="dlg-hint">Comparing the versions…</p>}
      {comparison && <Found comparison={comparison} />}
    </section>
  );
}

function Found({
  comparison: { fromVersion, toVersion, isKnown, changes, more },
}: {
  comparison: Comparison;
}) {
  if (!isKnown)
    return (
      <p className="dlg-hint">
        {`Version ${fromVersion} and ${toVersion} cannot be compared any more. Write what changed.`}
      </p>
    );
  if (changes.length === 0)
    return <p className="dlg-hint">No visible changes. You can still send a note.</p>;
  const total = changes.length + more;
  return (
    <>
      <p className="dlg-hint">
        {`Version ${fromVersion} → ${toVersion}, ${total === 1 ? '1 change' : `${total} changes`}`}
      </p>
      <ul className="change-list">
        {changes.map((change, index) => (
          <li key={index}>
            <ChangeLine change={change} />
          </li>
        ))}
      </ul>
      {total > MOST_SENT && (
        <p className="dlg-hint">{`The comment names the first ${MOST_SENT} and links to all.`}</p>
      )}
    </>
  );
}
