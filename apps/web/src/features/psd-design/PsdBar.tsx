import { formatKeys } from '@design-studio/editor-engine';
import { useEffect, useReducer } from 'react';
import { navigate } from '../../app/router.js';
import { timeAgo } from '../../files/relative-time.js';
import { useSignal } from '../../ui/use-signal.js';
import { counted, viewerPath } from '../psd-library/library.js';
import type { PsdLink, PsdState, SaveStep } from './psd-link.js';
import './psd-design.css';

const STEPS: Record<SaveStep, string> = {
  waiting: 'Waiting for another save…',
  drawing: 'Drawing new layers…',
  reading: 'Reading the PSD…',
  writing: 'Writing the PSD…',
  checking: 'Checking the new PSD…',
};
const MINUTE_MS = 60_000;

/** Tells whether the open design is in its PSD, and saves it there. */
export function PsdBar({ link, isMac }: { link: PsdLink; isMac: boolean }) {
  const state = useSignal(link.state);
  const isStarting = useSignal(link.isStarting);
  const { changes, outside } = useSignal(link.open);
  useEveryMinute();
  if (!state) return null;
  const { psd, base, saved, job } = state;
  const reason = link.whyNot();
  const isBusy = isStarting || job !== undefined;
  return (
    <section className="psd-bar" aria-label="PSD">
      <div className="psd-bar__head">
        <a
          className="psd-bar__name"
          href={viewerPath(psd.id)}
          data-tip={`Look at ${psd.name} in the library`}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            navigate(viewerPath(psd.id));
          }}
        >
          {psd.name}
        </a>
        <span className="psd-bar__version">Version {base.version}</span>
      </div>
      <div className="psd-bar__status">
        <Status link={link} state={state} />
        {outside > 0 && (
          <small>
            {counted(outside, 'layer')} outside of the frame {outside === 1 ? 'is' : 'are'} not part
            of the PSD
          </small>
        )}
        {saved && (
          <small>
            Last saved by {saved.by?.name ?? 'somebody'}, {timeAgo(saved.at)}
          </small>
        )}
      </div>
      {/* A button that is switched off gets no pointer events, so the tip is around it. */}
      <span className="psd-bar__save" data-tip={reason} tabIndex={reason && !job ? 0 : undefined}>
        <button
          className={`btn btn--md ${changes > 0 ? 'btn--primary' : 'btn--secondary'}`}
          type="button"
          disabled={isBusy || reason !== undefined}
          aria-describedby="psd-bar-status"
          data-tip={reason ? undefined : 'Save this design into the PSD of the library'}
          data-keys={reason ? undefined : formatKeys('⌘S', isMac)}
          onClick={() => void link.save()}
        >
          {isBusy && <span className="spinner" aria-hidden="true" />}
          {isBusy ? 'Saving…' : 'Save to PSD'}
        </button>
      </span>
    </section>
  );
}

function Status({ link, state }: { link: PsdLink; state: PsdState }) {
  const { changes, refusals } = useSignal(link.open);
  const { psd, baseline, newer, job } = state;
  const line = (text: string, kind = '', action?: { label: string; run: () => void }) => (
    <p className={`psd-bar__line ${kind}`.trim()} id="psd-bar-status" role="status">
      {text}
      {action && (
        <button className="psd-bar__action" type="button" onClick={action.run}>
          {action.label}
        </button>
      )}
    </p>
  );
  if (job) return line(`${job.by.name}: ${STEPS[job.step]}`);
  if (psd.isGone) return line('This PSD is not in the library any more.', 'is-problem');
  if (newer) {
    const name = `Version ${newer.version}${newer.by ? ` by ${newer.by.name}` : ''}`;
    if (!newer.isReady) return line(`${name} is being processed…`);
    if (changes === 0) return line(`${name} is on its way…`);
    const run = () => link.question.publish({ type: 'newer' });
    return line(`${name} is newer.`, 'is-problem', { label: 'Choose…', run });
  }
  if (baseline.problem) return line('This PSD can be looked at, but not changed here.');
  if (refusals.length > 0) {
    const run = () => link.question.publish({ type: 'refused', refusals });
    const text = `${counted(refusals.length, 'change')} cannot be saved.`;
    return line(text, 'is-problem', { label: 'Show', run });
  }
  if (changes > 0)
    return line(`${counted(changes, 'layer')} changed, not in the PSD yet`, 'is-open');
  return line('Everything is in the PSD');
}

/** Keeps “5 minutes ago” right. */
function useEveryMinute(): void {
  const [, again] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const timer = setInterval(again, MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
}
