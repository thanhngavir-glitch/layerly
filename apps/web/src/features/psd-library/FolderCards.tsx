import { useState, type DragEvent } from 'react';
import { errorMessage } from '../../app/api.js';
import { navigate } from '../../app/router.js';
import { Icon } from '../../ui/Icon.js';
import type { MenuItem } from '../../ui/Menu.js';
import { RenameInput } from '../../ui/RenameInput.js';
import { showToast } from '../../ui/Toast.js';
import { droppedFiles } from '../psd-sync/index.js';
import { DeleteDialog } from './dialogs.js';
import { draggedPsds, hasFiles, hasPsds } from './drag.js';
import {
  counted,
  fileUrl,
  folderPath,
  renameFolder,
  type PsdFolder,
  type PsdFolderSummary,
} from './library.js';
import { cardProps, copyLink, MoreButton, PlaceNote } from './parts.js';
import { uploads } from './UploadHost.js';

const COVERS = 3;

/** Folders that can be opened, changed, and take files that are dropped on them. */
export function FolderCards({
  folders,
  placeOf,
  onRename,
  onDeleted,
  onDropPsds,
  onTarget,
}: {
  folders: readonly PsdFolderSummary[];
  /** Where a folder is, when that is not clear from the page. */
  placeOf?: (folder: PsdFolderSummary) => string;
  /** Shows another name, before the server has it. */
  onRename: (id: string, name: string) => void;
  onDeleted: () => void;
  onDropPsds?: (ids: string[], folder: PsdFolder) => void;
  /** The folder that would take what is being dragged. */
  onTarget?: (folder: PsdFolder | undefined) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [renaming, setRenaming] = useState<string>();
  const [deleting, setDeleting] = useState<PsdFolderSummary>();
  const [target, setTarget] = useState<string>();

  const rename = async (folder: PsdFolderSummary, name: string | undefined) => {
    setRenaming(undefined);
    if (!name) return;
    onRename(folder.id, name);
    try {
      await renameFolder(folder.id, name);
    } catch (error) {
      onRename(folder.id, folder.name);
      showToast(errorMessage(error));
    }
  };
  const open = (folder: PsdFolderSummary) => navigate(folderPath(folder.id));
  const actionsOf = (folder: PsdFolderSummary) => {
    const canEdit = folder.role === 'editor';
    const change: MenuItem[] = [
      'separator',
      { label: 'Rename', run: () => setRenaming(folder.id) },
      { label: 'Delete…', danger: true, run: () => setDeleting(folder) },
    ];
    return {
      open: () => renaming !== folder.id && open(folder),
      select: () => setSelected(folder.id),
      menu: (): MenuItem[] => [
        { label: 'Open', run: () => open(folder) },
        { label: 'Copy link', run: () => copyLink(folderPath(folder.id)) },
        ...(canEdit ? change : []),
      ],
      ...(canEdit && {
        rename: () => setRenaming(folder.id),
        remove: () => setDeleting(folder),
      }),
    };
  };

  const point = (folder?: PsdFolderSummary) => {
    setTarget(folder?.id);
    onTarget?.(folder);
  };
  const dropProps = (folder: PsdFolderSummary) => {
    if (folder.role !== 'editor') return {};
    const takes = (event: DragEvent) => hasFiles(event) || (onDropPsds && hasPsds(event));
    return {
      onDragOver: (event: DragEvent) => {
        if (!takes(event)) return;
        event.preventDefault();
        // The page would take it for itself.
        event.stopPropagation();
        event.dataTransfer.dropEffect = hasFiles(event) ? 'copy' : 'move';
        if (target !== folder.id) point(folder);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) point();
      },
      onDrop: (event: DragEvent) => {
        if (!takes(event)) return;
        event.preventDefault();
        event.stopPropagation();
        point();
        if (hasFiles(event))
          void droppedFiles(event.dataTransfer).then((files) => uploads.add(files, folder.id));
        else onDropPsds!(draggedPsds(event), folder);
      },
    };
  };

  return (
    <>
      <div className="card-grid">
        {folders.map((folder) => {
          const actions = actionsOf(folder);
          const place = placeOf?.(folder);
          const state = `${selected === folder.id ? ' is-selected' : ''}${target === folder.id ? ' is-target' : ''}`;
          return (
            <article
              key={folder.id}
              className={`fcard fold${state}`}
              aria-label={`${folder.name}, folder`}
              {...cardProps(actions)}
              {...dropProps(folder)}
            >
              <div className="fold__thumbs">
                {Array.from({ length: COVERS }, (_, index) => {
                  const cover = folder.covers[index];
                  if (!cover) return <div key={index} className="empty" />;
                  return (
                    <div key={index}>
                      <img
                        src={fileUrl(cover, 'thumbnail')}
                        alt=""
                        draggable={false}
                        loading="lazy"
                      />
                    </div>
                  );
                })}
              </div>
              <div className="fold__info">
                <Icon name="folder" />
                <div className="fcard__text">
                  {renaming === folder.id ? (
                    <RenameInput
                      className="fcard__rename"
                      label="Folder name"
                      value={folder.name}
                      onDone={(name) => void rename(folder, name)}
                    />
                  ) : (
                    <span className="fcard__name">{folder.name}</span>
                  )}
                  {place && <PlaceNote place={place} />}
                  <span className="fcard__meta">{insideOf(folder)}</span>
                </div>
                <MoreButton name={folder.name} items={actions.menu} />
              </div>
            </article>
          );
        })}
      </div>
      {deleting && (
        <DeleteDialog
          kind="folder"
          item={deleting}
          onClose={() => setDeleting(undefined)}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}

/** Everything in it, at every depth. */
function insideOf({ count, folderCount }: PsdFolderSummary): string {
  const files = counted(count, 'file');
  return folderCount > 0 ? `${counted(folderCount, 'folder')} · ${files}` : files;
}
