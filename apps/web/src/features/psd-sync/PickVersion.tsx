import { useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import { useMay } from '../../app/roles.js';
import { Dialog } from '../../ui/Dialog.js';
import { showToast } from '../../ui/Toast.js';
import { counted, formatBytes } from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { pickVersion, planPick, undoPick, type PickPlan, type Version } from './sync-api.js';

/** Whether picking this version would change anything. */
const isUseful = (version: Version, versions: readonly Version[]) =>
  !(version.isPicked && version.isCurrent) ||
  versions.some(({ id, expiresAt }) => id !== version.id && !expiresAt);

/** What people who may pick can do with a version. Everybody else sees nothing here. */
export function PickButtons({
  psdId,
  version,
  versions,
  onChanged,
}: {
  psdId: string;
  version: Version;
  versions: readonly Version[];
  /** The version that is picked now is not the same one when an older one was brought back. */
  onChanged: (pickedId?: string) => void;
}) {
  const [isAsking, setAsking] = useState(false);
  const [isBusy, setBusy] = useState(false);
  if (!useMay('pickVersions')) return null;
  const undo = async () => {
    setBusy(true);
    try {
      await undoPick(psdId);
      showToast('Nothing is picked any more, and no version is deleted for it');
    } catch (error) {
      showToast(errorMessage(error));
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <>
      {version.isPicked && (
        <button
          className="btn btn--secondary btn--md"
          type="button"
          disabled={isBusy}
          onClick={() => void undo()}
        >
          Undo pick
        </button>
      )}
      {isUseful(version, versions) && (
        <button
          className="btn btn--secondary btn--md"
          type="button"
          onClick={() => setAsking(true)}
        >
          Pick this version
        </button>
      )}
      {isAsking && (
        <PickDialog
          psdId={psdId}
          version={version}
          onClose={() => setAsking(false)}
          onPicked={onChanged}
        />
      )}
    </>
  );
}

/** Says what is deleted before anything happens, and asks again when that is different by then. */
function PickDialog({
  psdId,
  version,
  onClose,
  onPicked,
}: {
  psdId: string;
  version: Version;
  onClose: () => void;
  onPicked: (versionId: string) => void;
}) {
  const [plan, setPlan] = useState<PickPlan>();
  const [failure, setFailure] = useState<string>();
  const [isBusy, setBusy] = useState(false);
  /** The newest version when the question was asked first. */
  const [asked, setAsked] = useState<string>();
  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    planPick(psdId, version.id).then(
      (next) => {
        if (mine !== round.current) return;
        setPlan(next);
        setAsked((known) => known ?? next.newestId);
        setFailure(undefined);
      },
      (error) => {
        if (mine !== round.current) return;
        const isGone = error instanceof ApiError && error.status === 404;
        setPlan(undefined);
        setFailure(isGone ? 'This version is not there any more.' : errorMessage(error));
      },
    );
  };
  useLiveReload(load, `${psdId} ${version.id}`);
  useEffect(() => () => void (round.current += 1), []);

  const pick = async () => {
    setBusy(true);
    try {
      const { version: picked } = await pickVersion(psdId, version.id, plan!.newestId);
      const isSame = picked.id === version.id;
      const name = `Version ${version.number} is picked`;
      showToast(isSame ? name : `${name}. It is version ${picked.number} now.`);
      onClose();
      onPicked(picked.id);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'changed') load();
      else showToast(errorMessage(error));
      setBusy(false);
    }
  };
  const isChanged = plan !== undefined && plan.newestId !== asked;
  return (
    <Dialog
      title={`Pick version ${version.number}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`btn btn--md ${plan?.count === 0 ? 'btn--primary' : 'btn--danger'}`}
            type="button"
            disabled={!plan || isBusy}
            onClick={() => void pick()}
          >
            {plan && plan.count > 0
              ? `Pick and delete ${counted(plan.count, 'version')}`
              : 'Pick this version'}
          </button>
        </>
      }
    >
      {failure && <p role="alert">{failure}</p>}
      {!plan && !failure && <p>Looking at the other versions…</p>}
      {plan && (
        <div className="pick-plan" aria-live="polite">
          {isChanged && (
            <p className="pick-plan__warning">
              Somebody saved a newer version in the meantime. Look at this again.
            </p>
          )}
          <PlanText plan={plan} number={version.number} />
        </div>
      )}
    </Dialog>
  );
}

const DATE = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });

function PlanText({ plan, number }: { plan: PickPlan; number: number }) {
  const { isRestored, count, expiresAt, freedBytes, openComments, newer } = plan;
  return (
    <>
      {isRestored && (
        <p>
          Version {number} is not the newest one. It comes back as a new version, and linked
          computers get it.
        </p>
      )}
      {count === 0 ? (
        <p>There is no other version of this file, so nothing is deleted.</p>
      ) : (
        <>
          <p>
            <b>
              {isRestored
                ? 'All old versions'
                : count === 1
                  ? 'The other version'
                  : 'All other versions'}{' '}
              ({count}) will be deleted for good
            </b>{' '}
            by {DATE.format(new Date(expiresAt))}. Until then you can undo this.
          </p>
          <ul>
            <li>
              {freedBytes > 0
                ? `Frees at least ${formatBytes(freedBytes)}.`
                : 'Frees no space, because other versions or files have the same content.'}
            </li>
            {openComments > 0 && (
              <li>{counted(openComments, 'unresolved comment')} on them will be deleted too.</li>
            )}
            {newer.length > 0 && (
              <li>
                Newer work is among them:{' '}
                {newer
                  .map((each) => `version ${each.number} by ${each.author?.name ?? 'somebody'}`)
                  .join(', ')}
                .
              </li>
            )}
          </ul>
        </>
      )}
    </>
  );
}
