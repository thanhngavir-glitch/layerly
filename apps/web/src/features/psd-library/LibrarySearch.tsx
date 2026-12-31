import { useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { navigate } from '../../app/router.js';
import { Icon } from '../../ui/Icon.js';
import type { MenuItem } from '../../ui/Menu.js';
import { FileCard } from './FileCard.js';
import { FolderCards } from './FolderCards.js';
import {
  counted,
  download,
  fileUrl,
  folderPath,
  listFiles,
  listFolders,
  viewerPath,
  type PsdFile,
} from './library.js';
import { useLiveReload } from './live-updates.js';
import { cardProps, copyLink, EmptyState, LoadFailure } from './parts.js';
import { findInLibrary, pathOf, type Whole } from './tree.js';

const LABEL = 'Search all folders and PSD files';

export function SearchField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="fb-search psd-search">
      <Icon name="search" />
      <input
        type="search"
        placeholder={LABEL}
        aria-label={LABEL}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** What the whole library has for a search. A folder that shows its own matches is `from`. */
export function SearchResults({
  query,
  from,
  hasOwn = false,
}: {
  query: string;
  from?: string;
  /** Whether the page has found something itself. */
  hasOwn?: boolean;
}) {
  const [whole, setWhole] = useState<Whole>();
  const [failure, setFailure] = useState<string>();
  const [selected, setSelected] = useState<string>();

  // Answers can arrive in another order than the questions.
  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    Promise.all([listFolders(), listFiles()]).then(
      ([folders, files]) => {
        if (mine !== round.current) return;
        setWhole({ folders, files });
        setFailure(undefined);
      },
      (error) => mine === round.current && setFailure(errorMessage(error)),
    );
  };
  useLiveReload(load, 'search');
  const found = useMemo(() => whole && findInLibrary(whole, query, from), [whole, query, from]);

  if (failure && !whole) return <LoadFailure text={failure} onRetry={load} />;
  if (!whole || !found)
    return (
      <div className="fb-empty" role="status">
        Searching the library…
      </div>
    );
  const { folders, files } = found;
  if (folders.length + files.length === 0)
    return hasOwn ? null : (
      <EmptyState icon="search">
        <div role="status">No folders or files match “{query.trim()}”.</div>
      </EmptyState>
    );

  const showName = (id: string, name: string) =>
    setWhole({
      ...whole,
      folders: whole.folders.map((folder) => (folder.id === id ? { ...folder, name } : folder)),
    });
  const placeOf = ({ projectId }: PsdFile) => pathOf({ parentId: projectId }, whole.folders);
  const actionsOf = (file: PsdFile) => {
    const open = () => navigate(viewerPath(file.id));
    return {
      open,
      select: () => setSelected(file.id),
      menu: (): MenuItem[] => [
        { label: 'Open', run: open },
        { label: 'Open its folder', run: () => navigate(folderPath(file.projectId)) },
        { label: 'Download original', run: () => download(fileUrl(file, 'original')) },
        { label: 'Copy link', run: () => copyLink(viewerPath(file.id)) },
      ],
    };
  };
  return (
    <section className="psd-found" aria-label={from ? 'In other folders' : 'Search results'}>
      <div className="fb-count" role="status">
        {from && 'In other folders: '}
        {[
          ...(folders.length > 0 ? [counted(folders.length, 'folder')] : []),
          ...(files.length > 0 ? [counted(files.length, 'file')] : []),
        ].join(' · ')}
      </div>
      {folders.length > 0 && (
        <FolderCards
          folders={folders}
          placeOf={(folder) => pathOf(folder, whole.folders)}
          onRename={showName}
          onDeleted={load}
        />
      )}
      {files.length > 0 && (
        <div className="card-grid">
          {files.map((file) => {
            const actions = actionsOf(file);
            return (
              <FileCard
                key={file.id}
                file={file}
                place={placeOf(file)}
                isSelected={selected === file.id}
                menu={actions.menu}
                {...cardProps(actions)}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
