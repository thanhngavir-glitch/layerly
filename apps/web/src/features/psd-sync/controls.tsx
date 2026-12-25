import { errorMessage } from '../../app/api.js';
import { NO_LIBRARY_CHANGES, useMay } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { useAppStore } from '../../app/store.js';
import { Icon } from '../../ui/Icon.js';
import type { MenuItem } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import { commentsPath, type PsdFile } from '../psd-library/library.js';
import { openSyncDialog } from './dialogs-state.js';
import { namesOf } from './EditDialog.js';
import { SyncStatus } from './FilesDialog.js';
import { linkFile } from './link-actions.js';
import { stopEditing } from './sync-api.js';
import { sync } from './sync.js';
import { useLink, useLinkedFolders, useLinks } from './use-sync.js';

const edit = (psd: PsdFile) =>
  openSyncDialog(sync.value ? { kind: 'edit', psd } : { kind: 'unavailable', psd });
const finish = (psd: PsdFile) =>
  void stopEditing(psd.id).then(
    () => showToast(`You are done with ${psd.name}`),
    (error) => showToast(errorMessage(error)),
  );
const isMine = (psd: PsdFile) =>
  psd.editors.some(({ id }) => id === useAppStore.getState().user?.id);

/** What the menu of a file offers for working on it in Photoshop. */
export function editItems(psd: PsdFile, folder: string): MenuItem[] {
  const looking: MenuItem[] = [
    { label: 'Versions', run: () => openSyncDialog({ kind: 'versions', psdId: psd.id }) },
    { label: 'Comments', run: () => navigate(commentsPath(psd.id)) },
  ];
  if (psd.role !== 'editor') return looking;
  return [
    { label: 'Edit in Photoshop', run: () => edit(psd) },
    ...(isMine(psd) ? [{ label: 'Done editing', run: () => finish(psd) }] : []),
    ...(sync.value
      ? [{ label: 'Link to a file on this computer…', run: () => void linkFile(psd, folder) }]
      : []),
    ...looking,
  ];
}

/** Says who is working on a file, on its card and next to its layers. */
export function EditingNote({ psd }: { psd: PsdFile }) {
  const me = useAppStore((state) => state.user?.id);
  if (psd.editors.length === 0) return null;
  const others = psd.editors.filter(({ id }) => id !== me);
  const names = namesOf([
    ...(others.length < psd.editors.length ? [{ id: '', name: 'You' }] : []),
    ...others,
  ]);
  const isOne = psd.editors.length === 1 && others.length === 1;
  return (
    <span className="editing-note">
      <Icon name="pen-line" />
      {names} {isOne ? 'is' : 'are'} editing
    </span>
  );
}

/** How the file on this computer is doing, if there is one. */
export function LinkChip({ psdId }: { psdId: string }) {
  const view = useLink(psdId);
  if (!view) return null;
  const { action, ...status } = view.description;
  return (
    <button
      className="sync-chip"
      type="button"
      data-tip="File on this computer"
      onClick={(event) => {
        event.stopPropagation();
        if (action === 'compare') openSyncDialog({ kind: 'conflict', linkId: view.link.id });
        else openSyncDialog({ kind: 'files' });
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <SyncStatus {...status} />
    </button>
  );
}

/** Opens the list of linked files, and shows when one of them needs the person. */
export function FilesButton() {
  const isAvailable = useSignal(sync) !== undefined;
  const links = useLinks();
  const folders = useLinkedFolders();
  const mayWrite = useMay('writeLibrary');
  const count = links.filter(({ description }) => description.tone === 'attention').length;
  if (!isAvailable || (!mayWrite && links.length + folders.length === 0)) return null;
  return (
    <button
      className={`icon-btn icon-btn--lg bell${count > 0 ? ' has-unread' : ''}`}
      type="button"
      aria-label={
        count > 0 ? `Files on this computer, ${count} need attention` : 'Files on this computer'
      }
      data-tip="Files on this computer"
      onClick={() => openSyncDialog({ kind: 'files' })}
    >
      <Icon name="link" />
    </button>
  );
}

/** Everything about working on one file in Photoshop, in the panel next to it. */
export function PhotoshopSection({ psd }: { psd: PsdFile }) {
  const mine = isMine(psd);
  return (
    <section className="ps photoshop-section" aria-label="Photoshop">
      <div className="ps__head">
        <span className="ps__title">Photoshop</span>
      </div>
      <div className="photoshop-section__body">
        <EditingNote psd={psd} />
        <LinkChip psdId={psd.id} />
        {psd.role === 'editor' && (
          <button className="btn btn--primary btn--md" type="button" onClick={() => edit(psd)}>
            Edit in Photoshop
          </button>
        )}
        {psd.role !== 'editor' && <p className="sync-hint">{NO_LIBRARY_CHANGES}</p>}
        {mine && (
          <button className="btn btn--secondary btn--md" type="button" onClick={() => finish(psd)}>
            Done editing
          </button>
        )}
        <button
          className="btn btn--secondary btn--md"
          type="button"
          onClick={() => openSyncDialog({ kind: 'versions', psdId: psd.id })}
        >
          Versions
        </button>
      </div>
    </section>
  );
}
