import { useMemo, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../../app/api.js';
import { useMay } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { Workspace } from '../../files/Workspace.js';
import { Icon } from '../../ui/Icon.js';
import type { MenuItem } from '../../ui/Menu.js';
import { RenameInput } from '../../ui/RenameInput.js';
import { showToast } from '../../ui/Toast.js';
import { DeleteDialog, NewFolderDialog } from './dialogs.js';
import {
  counted,
  createFolder,
  fileUrl,
  folderPath,
  listFolders,
  renameFolder,
  type PsdFolderSummary,
} from './library.js';
import { useLiveReload } from './live-updates.js';
import { cardProps, copyLink, EmptyState, LoadFailure, MoreButton } from './parts.js';

const COVERS = 3;

/** All folders of the shared library. */
export function FoldersPage() {
  const [folders, setFolders] = useState<PsdFolderSummary[]>();
  const [failure, setFailure] = useState<string>();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const [renaming, setRenaming] = useState<string>();
  const [deleting, setDeleting] = useState<PsdFolderSummary>();
  const [isCreating, setCreating] = useState(false);
  const mayWrite = useMay('writeLibrary');

  // Answers can arrive in another order than the questions.
  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    listFolders().then(
      (all) => {
        if (mine !== round.current) return;
        setFolders(all);
        setFailure(undefined);
      },
      (error) => mine === round.current && setFailure(errorMessage(error)),
    );
  };
  useLiveReload(load, 'folders');

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    return (folders ?? [])
      .filter(({ name }) => name.toLowerCase().includes(text))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [folders, query]);

  const rename = async (folder: PsdFolderSummary, name: string | undefined) => {
    setRenaming(undefined);
    if (!name) return;
    const show = (next: string) =>
      setFolders((all) =>
        all?.map((other) => (other.id === folder.id ? { ...other, name: next } : other)),
      );
    show(name);
    try {
      await renameFolder(folder.id, name);
    } catch (error) {
      show(folder.name);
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

  let content: ReactNode;
  if (failure && !folders) content = <LoadFailure text={failure} onRetry={load} />;
  else if (!folders) content = <div className="fb-empty">Loading folders…</div>;
  else if (shown.length === 0)
    content = (
      <EmptyState icon="folder">
        <div>
          {query
            ? `No folders match “${query}”.`
            : mayWrite
              ? 'No folders yet. Create one to share Photoshop files with the team.'
              : 'No folders yet.'}
        </div>
      </EmptyState>
    );
  else
    content = (
      <div className="card-grid">
        {shown.map((folder) => {
          const actions = actionsOf(folder);
          return (
            <article
              key={folder.id}
              className={`fcard fold${selected === folder.id ? ' is-selected' : ''}`}
              aria-label={`${folder.name}, folder`}
              {...cardProps(actions)}
            >
              <div className="fold__thumbs">
                {Array.from({ length: COVERS }, (_, index) => {
                  const cover = folder.covers[index];
                  if (!cover) return <div key={index} className="empty" />;
                  return (
                    <div key={index}>
                      <img src={fileUrl(cover, 'thumbnail')} alt="" draggable={false} />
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
                  <span className="fcard__meta">{counted(folder.count, 'file')}</span>
                </div>
                <MoreButton name={folder.name} items={actions.menu} />
              </div>
            </article>
          );
        })}
      </div>
    );

  return (
    <Workspace
      crumb="PSD Library"
      page="psd"
      search={{ value: query, onChange: setQuery }}
      actions={
        mayWrite && (
          <button
            className="btn btn--primary btn--md"
            type="button"
            onClick={() => setCreating(true)}
          >
            <Icon name="folder-plus" />
            New folder
          </button>
        )
      }
    >
      {content}
      {isCreating && mayWrite && (
        <NewFolderDialog
          onClose={() => setCreating(false)}
          onCreate={async (name) => {
            const folder = await createFolder(name);
            navigate(folderPath(folder.id));
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          kind="folder"
          item={deleting}
          onClose={() => setDeleting(undefined)}
          onDeleted={load}
        />
      )}
    </Workspace>
  );
}
