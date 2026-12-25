import { useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { Dialog } from '../../ui/Dialog.js';
import { showToast } from '../../ui/Toast.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { closeSyncDialog } from './dialogs-state.js';
import { listVersions, type Version } from './sync-api.js';
import type { Sync } from './sync.js';
import { useLinks } from './use-sync.js';
import { VersionPicture } from './VersionsDialog.js';

/** Shows both versions of a file and lets the person choose. Neither of them is lost. */
export function ConflictDialog({ linkId, sync: { engine } }: { linkId: string; sync: Sync }) {
  const link = useLinks().find((view) => view.link.id === linkId)?.link;
  const [versions, setVersions] = useState<Version[]>();
  const [isBusy, setBusy] = useState(false);
  const load = () => {
    if (link) listVersions(link.psdId).then(setVersions, (error) => showToast(errorMessage(error)));
  };
  useLiveReload(load, `${link?.psdId} ${link?.conflict?.versionId}`, link?.projectId);
  const mine = versions?.find(({ id }) => id === link?.conflict?.versionId);
  const newest = versions?.find(({ isCurrent }) => isCurrent);

  const choose = async (choice: 'mine' | 'library') => {
    setBusy(true);
    try {
      await engine.resolve(linkId, choice, newest!.hash);
      closeSyncDialog();
    } catch (error) {
      // Somebody saved once more, so there is something new to look at.
      showToast(errorMessage(error));
      load();
    } finally {
      setBusy(false);
    }
  };
  if (!link?.conflict)
    return (
      <Dialog title="Nothing to choose" onClose={closeSyncDialog}>
        This was solved already.
      </Dialog>
    );
  const isGone = versions !== undefined && !mine;
  const isReady = versions && newest && !isBusy;
  return (
    <Dialog
      title={`Two versions of ${link.name}`}
      onClose={closeSyncDialog}
      isWide
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={closeSyncDialog}>
            Decide later
          </button>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={!isReady}
            onClick={() => void choose('library')}
          >
            Use the library’s version
          </button>
          <button
            className="btn btn--primary btn--md"
            type="button"
            disabled={!isReady}
            onClick={() => void choose('mine')}
          >
            Use my version
          </button>
        </>
      }
    >
      <p className="dlg-text">
        {isGone
          ? 'What you saved is not in the library any more, because another version was picked. It is only on this computer now. “Use my version” sends it again, and “Use the library’s version” replaces it for good.'
          : 'What you saved was not made from the newest version. Both are kept in the version history, whatever you choose. “Use the library’s version” also changes the file on this computer.'}
      </p>
      {versions && newest ? (
        <div className="versions__pictures">
          {mine && <VersionPicture psdId={link.psdId} version={mine} title="My version" />}
          <VersionPicture psdId={link.psdId} version={newest} title="In the library" />
        </div>
      ) : (
        <p>Loading both versions…</p>
      )}
    </Dialog>
  );
}
