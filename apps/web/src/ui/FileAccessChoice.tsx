import { useId, useState } from 'react';
import { errorMessage } from '../app/api.js';
import { saveFileAccess, type FileAccess } from '../app/file-access.js';
import { useAppStore } from '../app/store.js';
import { Icon } from './Icon.js';

const CHOICES = [
  {
    isPrivate: false,
    label: 'Public – anyone with the link',
    hint: 'Everyone with an account here who has the link can open this file and edit it.',
  },
  {
    isPrivate: true,
    label: 'Private – only you',
    hint: 'Nobody else can open it, not even an admin. Whoever has it open now is disconnected.',
  },
];

type Props = {
  fileId: string;
  access: FileAccess;
  onChange: (access: FileAccess) => void;
};

/** Who can open a file. The owner chooses, and everybody else sees what was chosen. */
export function FileAccessChoice({ fileId, access, onChange }: Props) {
  const { isPrivate, owner, belongsToPsd } = access;
  const isOwner = useAppStore(({ user }) => user?.id === owner.id);
  const id = useId();
  const [failure, setFailure] = useState<string>();
  const [isSaving, setSaving] = useState(false);

  if (!isOwner || belongsToPsd)
    return (
      <div className="copy-field" role="group" aria-labelledby={id}>
        <span className="dlg-label" id={id}>
          Who can open this file
        </span>
        <p className="access__state">
          <Icon name={isPrivate ? 'lock' : 'users'} />
          {CHOICES[isPrivate ? 1 : 0]!.label}
        </p>
        <p className="dlg-hint">
          {belongsToPsd
            ? 'This file belongs to a PSD. The whole team works in it and saves to that PSD, so it cannot be private.'
            : `Only ${owner.name}, who owns this file, can change this.`}
        </p>
      </div>
    );

  const choose = async (wanted: boolean) => {
    if (isSaving || wanted === isPrivate) return;
    setSaving(true);
    setFailure(undefined);
    onChange({ ...access, isPrivate: wanted });
    try {
      onChange(await saveFileAccess(fileId, wanted));
    } catch (error) {
      onChange(access);
      setFailure(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <fieldset className="copy-field access" aria-busy={isSaving}>
      <legend className="dlg-label">Who can open this file</legend>
      {CHOICES.map((choice, index) => (
        <label className="access__choice" key={choice.label}>
          <input
            type="radio"
            name={id}
            checked={choice.isPrivate === isPrivate}
            aria-labelledby={`${id}-${index}`}
            aria-describedby={`${id}-${index}-hint`}
            onChange={() => void choose(choice.isPrivate)}
          />
          <span>
            <span id={`${id}-${index}`}>{choice.label}</span>
            <span className="dlg-hint" id={`${id}-${index}-hint`}>
              {choice.hint}
            </span>
          </span>
        </label>
      ))}
      {failure && (
        <p className="dlg-hint access__failure" role="alert">
          {failure}
        </p>
      )}
    </fieldset>
  );
}

/** The small lock on a file that nobody else can open. */
export const PrivateMark = () => (
  <span
    className="private-mark"
    role="img"
    aria-label="Private"
    data-tip="Private – only you can open it"
  >
    <Icon name="lock" />
  </span>
);
