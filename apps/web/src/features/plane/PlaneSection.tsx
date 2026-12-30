import { useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { copyText } from '../../ui/copy-text.js';
import { Icon } from '../../ui/Icon.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import { PickTaskDialog } from './PickTaskDialog.js';
import { PlaneLinks, type PlaneLink } from './plane-links.js';
import './plane.css';

type Props = {
  links: PlaneLinks;
  /** The selected layer. Nothing for a PSD. */
  nodeId?: string;
  name: string;
  /** Whether a new link can be made. One that is there can always be removed. */
  canLink: boolean;
};

export function PlaneSection({ links, nodeId, name, canLink }: Props) {
  const state = useSignal(links.state);
  const [isPicking, setPicking] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState<string>();
  const mine = state.links.filter((link) => link.nodeId === (nodeId ?? null));
  if (!state.isConnected || (!canLink && mine.length === 0)) return null;
  const remove = ({ code }: PlaneLink) => {
    setRemoving(code);
    setError(undefined);
    links
      .remove(code)
      .catch((error) => setError(errorMessage(error)))
      .finally(() => setRemoving(undefined));
  };
  return (
    <section className={`ps${mine.length === 0 ? ' is-empty' : ''}`} aria-label="Plane task">
      <div className="ps__head">
        <span className="ps__title">Plane task</span>
        {canLink && (
          <button
            className="icon-btn"
            type="button"
            aria-label="Link to a Plane task"
            data-tip="Link to a Plane task"
            onClick={() => setPicking(true)}
          >
            <Icon name="link" />
          </button>
        )}
      </div>
      {mine.map((link) => (
        <div key={link.code}>
          <div className="plane-task">
            <TaskName link={link} />
            <button
              className="icon-btn"
              type="button"
              aria-label={`Copy name of ${link.key}`}
              data-tip="Copy key and name"
              onClick={() => void copyText(`${link.key} ${link.name}`, { done: 'Task copied' })}
            >
              <Icon name="copy" />
            </button>
            <button
              className="icon-btn"
              type="button"
              aria-label={`Remove link to ${link.key}`}
              data-tip="Remove link"
              disabled={removing === link.code}
              onClick={() => remove(link)}
            >
              <Icon name="minus" />
            </button>
          </div>
          {!link.isConfirmed && (
            <p className="ps__hint">
              Plane has not confirmed this link. Link it again or remove it.
            </p>
          )}
        </div>
      ))}
      {error && (
        <p className="ps__hint ps__hint--warning" role="alert">
          {error}
        </p>
      )}
      {isPicking && canLink && (
        <PickTaskDialog
          name={name}
          onPick={async ({ id, key, name: taskName }) => {
            const scene = nodeId === undefined ? {} : { nodeId, name };
            const link = await links.link({ taskId: id, taskKey: key, taskName, ...scene });
            setError(undefined);
            showToast(`Linked to ${link.key}`);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  );
}

export function PsdPlaneSection({ psdId, name }: { psdId: string; name: string }) {
  const [links] = useState(() => new PlaneLinks({ psdId }));
  return <PlaneSection links={links} name={name} canLink />;
}

/** The key and name of a task, which opens it in Plane once Plane has confirmed the link. */
function TaskName({ link: { key, name, url } }: { link: PlaneLink }) {
  const text = (
    <>
      <b>{key}</b> <span>{name}</span>
    </>
  );
  return isWebAddress(url) ? (
    <a
      className="plane-task__name"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      data-tip="Open in Plane"
    >
      {text}
    </a>
  ) : (
    <span className="plane-task__name">{text}</span>
  );
}

/** Anything else, such as `javascript:`, must not become a link. */
export const isWebAddress = (url: string | null): url is string => /^https?:\/\//i.test(url ?? '');
