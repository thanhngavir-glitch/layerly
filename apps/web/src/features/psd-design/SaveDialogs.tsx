import type { ReactNode } from 'react';
import { useMay } from '../../app/roles.js';
import { Dialog } from '../../ui/Dialog.js';
import { useSignal } from '../../ui/use-signal.js';
import type { PsdLink } from './psd-link.js';

const MAX_NAMES = 12;

type ButtonProps = { label: string; kind?: 'primary' | 'secondary'; run: () => void };
const Button = ({ label, kind = 'secondary', run }: ButtonProps) => (
  <button className={`btn btn--${kind} btn--md`} type="button" onClick={run}>
    {label}
  </button>
);

/** What somebody has to know or decide before the design can go into its PSD. */
export function SaveDialogs({ link, onClose }: { link: PsdLink; onClose: () => void }) {
  const question = useSignal(link.question);
  const state = useSignal(link.state);
  const maySave = useMay('writeLibrary');
  if (!question || !state) return null;
  const close = () => {
    link.question.publish(undefined);
    onClose();
  };
  if (question.type === 'ask') {
    const { notices, digest, beside } = question;
    return (
      <Dialog
        title="Some layers will be different in Photoshop"
        onClose={close}
        footer={
          <>
            <Button label="Cancel" run={close} />
            <Button
              label="Save to PSD"
              kind="primary"
              run={() => void link.save({ agreed: digest, beside })}
            />
          </>
        }
      >
        <p>Nothing has been saved yet. This is what will happen:</p>
        <ul className="save-list">
          {notices.map(({ text, layers }) => (
            <li key={text}>
              <b>{names(layers)}</b>
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    );
  }
  if (question.type === 'refused')
    return (
      <Dialog
        title="This cannot be saved to the PSD"
        onClose={close}
        footer={<Button label="OK" kind="primary" run={close} />}
      >
        <p>Nothing was saved. Undo or change this first, then save again:</p>
        <ul className="save-list">
          {question.refusals.map(({ layer, text }, index) => (
            <li key={index}>
              {layer && <b>{layer}</b>}
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    );
  if (question.type === 'failed')
    return (
      <Dialog
        title="The design was not saved"
        onClose={close}
        footer={
          <>
            <Button label="Close" run={close} />
            <Button label="Try again" kind="primary" run={() => void link.save()} />
          </>
        }
      >
        <p>{question.message}</p>
        <p>The PSD in the library and this design are as they were.</p>
      </Dialog>
    );
  const { newer } = state;
  // Somebody else decided it in the meantime.
  if (!newer) return null;
  const { version, by } = newer;
  return (
    <Dialog
      title="The PSD has a newer version"
      onClose={close}
      footer={<Button label="Cancel" run={close} />}
    >
      <p>
        {by?.name ?? 'Somebody'} saved version {version}, and this design has changes that are not
        in it.
      </p>
      <div className="save-choices">
        <Choice
          title={`Take version ${version}`}
          run={() => void link.takeNewest()}
          isOff={!newer.isReady}
        >
          The changes made here leave this design. They are kept in a design file of their own.
        </Choice>
        {maySave && (
          <Choice title="Save beside it" run={() => void link.save({ beside: true })}>
            This design becomes a version of its own in the list, and version {version} stays the
            current one. Afterwards this design shows version {version}.
          </Choice>
        )}
      </div>
    </Dialog>
  );
}

function Choice({
  title,
  run,
  isOff = false,
  children,
}: {
  title: string;
  run: () => void;
  isOff?: boolean;
  children: ReactNode;
}) {
  return (
    <button className="save-choice" type="button" disabled={isOff} onClick={run}>
      <b>{title}</b>
      <span>{children}</span>
    </button>
  );
}

function names(layers: readonly string[]): string {
  const rest = layers.length - MAX_NAMES;
  return `${layers.slice(0, MAX_NAMES).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
}
