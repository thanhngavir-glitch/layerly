import { useMemo, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../../app/api.js';
import { useMay } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { Workspace } from '../../files/Workspace.js';
import { Icon } from '../../ui/Icon.js';
import { NewFolderDialog } from './dialogs.js';
import { FolderCards } from './FolderCards.js';
import { createFolder, folderPath, listFolders, type PsdFolderSummary } from './library.js';
import { useLiveReload } from './live-updates.js';
import { EmptyState, LoadFailure } from './parts.js';
import { byFolderName, pathOf } from './tree.js';

/** The folders at the top of the shared library. Searching finds those in them as well. */
export function FoldersPage() {
  const [folders, setFolders] = useState<PsdFolderSummary[]>();
  const [failure, setFailure] = useState<string>();
  const [query, setQuery] = useState('');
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
      .filter(({ name, parentId }) => (text ? name.toLowerCase().includes(text) : !parentId))
      .sort(byFolderName);
  }, [folders, query]);
  const showName = (id: string, name: string) =>
    setFolders((all) => all?.map((folder) => (folder.id === id ? { ...folder, name } : folder)));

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
      <FolderCards
        folders={shown}
        placeOf={query ? (folder) => pathOf(folder, folders) : undefined}
        onRename={showName}
        onDeleted={load}
      />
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
    </Workspace>
  );
}
