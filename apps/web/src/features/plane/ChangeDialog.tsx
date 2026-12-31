import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { Dialog } from '../../ui/Dialog.js';
import { showToast } from '../../ui/Toast.js';
import type { PsdFile } from '../psd-library/library.js';
import { ChangeLine } from './ChangeLine.js';
import { ChangePictures } from './ChangePictures.js';
import { choose, groupsOf, type ChangeGroup } from './choosing.js';
import { versionInUse, type Comparison, type PlaneLink, type PlaneLinks } from './plane-links.js';
import { useComparison } from './use-comparison.js';

const LONGEST_NOTE = 2000;
/** Plane takes no more in one comment. */
const MOST_SENT = 50;

type Choice = { comparison: Comparison; chosen: ReadonlySet<number> };

/** Whoever changed the PSD picks what the people who do the tasks have to know. */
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
  const [choices, setChoices] = useState<Record<string, Choice | undefined>>({});
  const [isSending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const ids = { form: useId(), note: useId() };
  // Not `autoFocus`: the dialog could then not tell where the focus was before it opened.
  useEffect(() => input.current?.focus(), []);

  const text = note.trim();
  const isLoaded = waiting.every(({ code }) => choices[code]);
  const sendable = waiting.filter(({ code }) => text || choices[code]?.chosen.size);
  const send = async () => {
    if (isSending || !isLoaded || sendable.length === 0) return;
    setSending(true);
    setError(undefined);
    try {
      for (const { code } of sendable) {
        const { comparison, chosen } = choices[code]!;
        const { fromVersion, toVersion } = comparison;
        await links.tell(code, { fromVersion, toVersion, note: text, chosen: [...chosen] });
      }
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
      isWide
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
      {/* Not in the form: Enter on a tick box would send. */}
      <div className="task-changes-list">
        {waiting.map((link) => (
          <TaskChanges
            // Another version in use has another list.
            key={`${link.code} ${versionInUse(link)}`}
            link={link}
            file={file}
            choice={choices[link.code]}
            onChoice={(choice) => setChoices((all) => ({ ...all, [link.code]: choice }))}
          />
        ))}
      </div>
      <form
        id={ids.form}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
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
  choice,
  onChoice,
}: {
  link: PlaneLink;
  file: PsdFile;
  choice?: Choice;
  onChoice: (choice: Choice | undefined) => void;
}) {
  const { comparison, error } = useComparison(file, code);
  // Positions only mean something in the list they are from.
  useEffect(() => onChoice(comparison && { comparison, chosen: new Set() }), [comparison]);
  const task = work?.task ?? { key, name };
  return (
    <section className="task-changes" aria-label={task.key}>
      <header>
        <p>
          The comment goes to <b>{task.key}</b> {task.name}.{' '}
          {work && `${work.tells.join(', ')} will be told.`}
        </p>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        {!choice && !error && <p className="dlg-hint">Comparing the versions…</p>}
        {choice && <Summary choice={choice} onChoice={onChoice} />}
      </header>
      {choice &&
        groupsOf(choice.comparison.changes).map((group) => (
          <Group
            key={group.folder ?? ''}
            group={group}
            file={file}
            fromHash={choice.comparison.fromHash}
            chosen={choice.chosen}
            onChoose={(positions, isChosen) =>
              onChoice({ ...choice, chosen: choose(choice.chosen, positions, isChosen) })
            }
          />
        ))}
      {choice && choice.comparison.more > 0 && (
        <p className="dlg-hint">{`And ${choice.comparison.more} more that are not listed.`}</p>
      )}
    </section>
  );
}

function Summary({
  choice: { comparison, chosen },
  onChoice,
}: {
  choice: Choice;
  onChoice: (choice: Choice) => void;
}) {
  const { fromVersion, toVersion, isKnown, changes } = comparison;
  if (!isKnown)
    return (
      <p className="dlg-hint">
        {`Version ${fromVersion} and ${toVersion} cannot be compared any more. Write what changed.`}
      </p>
    );
  if (changes.length === 0)
    return <p className="dlg-hint">No visible changes. You can still send a note.</p>;
  return (
    <>
      <div className="task-changes__choice">
        <p className="dlg-hint">
          {`Version ${fromVersion} → ${toVersion} · `}
          <span role="status">{`${chosen.size} of ${changes.length} chosen`}</span>
        </p>
        <button
          className="btn btn--secondary"
          type="button"
          onClick={() => onChoice({ comparison, chosen: new Set(changes.keys()) })}
        >
          Select all
        </button>
        <button
          className="btn btn--secondary"
          type="button"
          onClick={() => onChoice({ comparison, chosen: new Set() })}
        >
          Clear
        </button>
      </div>
      {chosen.size > MOST_SENT && (
        <p className="dlg-hint">{`The comment names the first ${MOST_SENT} and links to all.`}</p>
      )}
    </>
  );
}

function Group({
  group: { folder = 'Not in a folder', items },
  file,
  fromHash,
  chosen,
  onChoose,
}: {
  group: ChangeGroup;
  file: PsdFile;
  fromHash: string | null;
  chosen: ReadonlySet<number>;
  onChoose: (positions: number[], isChosen: boolean) => void;
}) {
  const positions = items.map(({ at }) => at);
  const count = positions.filter((at) => chosen.has(at)).length;
  const isWhole = count === items.length;
  return (
    <div role="group" aria-label={folder}>
      <label className="check change-folder">
        <input
          type="checkbox"
          checked={isWhole}
          ref={(input) => {
            if (input) input.indeterminate = count > 0 && !isWhole;
          }}
          onChange={() => onChoose(positions, !isWhole)}
        />
        <b>{folder}</b>
        <small>{items.length === 1 ? '1 change' : `${items.length} changes`}</small>
      </label>
      <ul className="change-list">
        {items.map(({ at, change }) => (
          <li key={at}>
            <label className="check">
              <input
                type="checkbox"
                checked={chosen.has(at)}
                onChange={(event) => onChoose([at], event.target.checked)}
              />
              <ChangeLine change={change} />
              <ChangePictures file={file} change={change} fromHash={fromHash} />
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
