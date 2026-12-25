import { useEffect, useRef, useState } from 'react';
import { useMay } from '../../app/roles.js';
import { useAppStore } from '../../app/store.js';
import { Dialog } from '../../ui/Dialog.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import { counted, download, fileUrl, type PsdFile } from '../psd-library/library.js';
import { ConflictDialog } from './ConflictDialog.js';
import { REOPEN } from './describe-link.js';
import {
  closeSyncDialog,
  openSyncDialog,
  syncDialog,
  type SyncDialog,
} from './dialogs-state.js';
import { EditDialog } from './EditDialog.js';
import { FilesDialog, ReconnectDialog } from './FilesDialog.js';
import { startSync, sync, type Sync } from './sync.js';
import type { SyncEngineOptions } from './sync-engine.js';
import { VersionsDialog } from './VersionsDialog.js';
import './sync.css';

/** These change files of the library, or look at them without doing so. */
const READING = new Set<SyncDialog['kind']>(['files', 'versions', 'unavailable']);

type SyncEventInfo = Parameters<SyncEngineOptions['onEvent']>[0];

function announce({ kind, linkId, psd }: SyncEventInfo): void {
  const who = psd.uploader?.name ?? 'Somebody';
  const files = { label: 'Show', run: () => openSyncDialog({ kind: 'files' }) };
  if (kind === 'updated')
    showToast(`${psd.name} on this computer has the new version of ${who} now. ${REOPEN}`, files);
  else if (kind === 'newer') showToast(`${who} saved a new version of ${psd.name}.`, files);
  // Somebody who draws in the editor is not interrupted by a question.
  else if (window.location.pathname.startsWith('/editor/') || syncDialog.value)
    showToast(`There are two versions of ${psd.name}.`, {
      label: 'Compare',
      run: () => openSyncDialog({ kind: 'conflict', linkId }),
    });
  else openSyncDialog({ kind: 'conflict', linkId });
}

/** Most of the time people are in Photoshop. What happens meanwhile is told when they are back. */
function whenSeen(tell: (event: SyncEventInfo) => void) {
  const waiting = new Map<string, SyncEventInfo>();
  const flush = () => {
    if (document.visibilityState !== 'visible') return;
    for (const event of waiting.values()) tell(event);
    waiting.clear();
  };
  document.addEventListener('visibilitychange', flush);
  return {
    add: (event: SyncEventInfo) => {
      waiting.set(event.linkId, event);
      flush();
    },
    stop: () => document.removeEventListener('visibilitychange', flush),
  };
}

/** Keeps linked files in step on every page, and shows the dialogs about them. */
export function SyncHost() {
  const userId = useAppStore((state) => state.user?.id);
  const current = useSignal(sync);
  const dialog = useSignal(syncDialog);
  useEffect(() => {
    if (!userId) return;
    const events = whenSeen(announce);
    const stop = startSync(userId, events.add);
    return () => {
      stop();
      events.stop();
      closeSyncDialog();
    };
  }, [userId]);
  const mayWrite = useMay('writeLibrary');
  const mightWrite = useRef(mayWrite);
  useEffect(() => {
    const isDemoted = userId !== undefined && mightWrite.current && !mayWrite;
    mightWrite.current = mayWrite;
    if (isDemoted && sync.value && sync.value.engine.links.value.length > 0)
      showToast(
        'Your role changed. The files on this computer are not synced any more and stay as they are.',
        { label: 'Show', run: () => openSyncDialog({ kind: 'files' }) },
      );
  }, [userId, mayWrite]);
  const isRefused = dialog !== undefined && !mayWrite && !READING.has(dialog.kind);
  useEffect(() => {
    if (isRefused) closeSyncDialog();
  }, [isRefused]);
  if (!userId || !dialog || isRefused) return null;
  if (dialog.kind === 'versions') return <VersionsDialog key={dialog.psdId} psdId={dialog.psdId} />;
  if (dialog.kind === 'unavailable' || !current)
    return <UnavailableDialog psd={'psd' in dialog ? dialog.psd : undefined} />;
  if (dialog.kind === 'files') return <FilesDialog sync={current} />;
  if (dialog.kind === 'edit')
    return <EditDialog key={dialog.psd.id} psd={dialog.psd} sync={current} />;
  if (dialog.kind === 'allow') return <AllowDialog linkIds={dialog.linkIds} sync={current} />;
  if (dialog.kind === 'conflict')
    return <ConflictDialog key={dialog.linkId} linkId={dialog.linkId} sync={current} />;
  return <ReconnectDialog sync={current} />;
}

function AllowDialog({ linkIds, sync: { engine } }: { linkIds: string[]; sync: Sync }) {
  const [receives, setReceives] = useState(true);
  const finish = async () => {
    closeSyncDialog();
    if (receives) await engine.allow(linkIds);
    else for (const id of linkIds) await engine.setReceives(id, false);
  };
  const isOne = linkIds.length === 1;
  return (
    <Dialog
      title={`${counted(linkIds.length, 'file')} linked`}
      onClose={closeSyncDialog}
      footer={
        <button className="btn btn--primary btn--md" type="button" onClick={() => void finish()}>
          {receives ? 'Continue' : 'Done'}
        </button>
      }
    >
      <p className="dlg-text">
        When you save {isOne ? 'this file' : 'these files'} in Photoshop, the library updates by
        itself while Layerly is open.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={receives}
          onChange={(event) => setReceives(event.target.checked)}
        />
        Also update the {isOne ? 'file' : 'files'} on this computer
      </label>
      <p className="dlg-text sync-hint">
        {receives
          ? 'When somebody else saves a new version, your file gets it too. The browser asks for permission next. Choose “Allow on every visit”.'
          : 'You are told about new versions, and your file stays as it is.'}
      </p>
    </Dialog>
  );
}

function UnavailableDialog({ psd }: { psd?: PsdFile }) {
  return (
    <Dialog
      title="Use Chrome or Edge for this"
      onClose={closeSyncDialog}
      footer={
        psd && (
          <button
            className="btn btn--primary btn--md"
            type="button"
            onClick={() => download(fileUrl(psd, 'original'))}
          >
            Download file
          </button>
        )
      }
    >
      <p className="dlg-text">
        This browser cannot link files on your computer to the library. In Chrome or Edge, the
        library updates when you save in Photoshop.
      </p>
      {psd && (
        <p className="dlg-text">
          Here you can download the file, edit it, and upload it again with the same name. Then
          choose “Replace”.
        </p>
      )}
    </Dialog>
  );
}
