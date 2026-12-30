import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api, errorMessage, send, type FileRecord } from '../app/api.js';
import { copyLink, filePath } from '../app/links.js';
import { navigate } from '../app/router.js';
import { useAppStore } from '../app/store.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Dialog } from '../ui/Dialog.js';
import { PrivateMark } from '../ui/FileAccessChoice.js';
import { Icon } from '../ui/Icon.js';
import { openMenuAt, toggleMenu, type MenuItem } from '../ui/Menu.js';
import { RenameInput } from '../ui/RenameInput.js';
import { ShareDialog } from '../ui/ShareDialog.js';
import { showToast } from '../ui/Toast.js';
import { createFile } from './create-file.js';
import { timeAgo } from './relative-time.js';
import { Workspace } from './Workspace.js';

type Layout = 'grid' | 'list';
type Sort = 'Last modified' | 'Alphabetical';
const LAYOUT_KEY = 'ds-files-layout';

function Thumbnail({ file }: { file: FileRecord }) {
  const [missing, setMissing] = useState(false);
  if (!file.thumbnailAt || missing) return null;
  return (
    <img
      className="thumb"
      src={`/api/files/${file.id}/thumbnail?v=${file.thumbnailAt}`}
      alt=""
      draggable={false}
      onError={() => setMissing(true)}
    />
  );
}

export function FilesPage() {
  const user = useAppStore((state) => state.user)!;
  const [files, setFiles] = useState<FileRecord[]>();
  const [failure, setFailure] = useState<string>();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('Last modified');
  const [layout, setLayout] = useState<Layout>(
    localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid',
  );
  const [selected, setSelected] = useState<string>();
  const [renaming, setRenaming] = useState<string>();
  const [deleting, setDeleting] = useState<FileRecord>();
  const [sharing, setSharing] = useState<string>();

  const load = () => {
    setFailure(undefined);
    api<FileRecord[]>('/api/files')
      .then(setFiles)
      .catch((error) => setFailure(errorMessage(error)));
  };
  useEffect(load, []);

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    const found = (files ?? []).filter((file) => file.name.toLowerCase().includes(text));
    return found.sort((a, b) =>
      sort === 'Alphabetical'
        ? a.name.localeCompare(b.name)
        : b.updatedAt.localeCompare(a.updatedAt),
    );
  }, [files, query, sort]);

  const rename = async (file: FileRecord, name: string | undefined) => {
    setRenaming(undefined);
    if (!name) return;
    const replace = (next: FileRecord) =>
      setFiles((all) => all?.map((other) => (other.id === file.id ? next : other)));
    replace({ ...file, name });
    try {
      const saved = await send<FileRecord>('PATCH', `/api/files/${file.id}`, { name });
      replace({ ...file, ...saved });
    } catch (error) {
      replace(file);
      showToast(errorMessage(error));
    }
  };
  const remove = async (file: FileRecord) => {
    setDeleting(undefined);
    try {
      await send('DELETE', `/api/files/${file.id}`);
      setFiles((all) => all?.filter((other) => other.id !== file.id));
      showToast(`“${file.name}” deleted`);
    } catch (error) {
      showToast(errorMessage(error));
    }
  };
  const open = (file: FileRecord) => navigate(`/editor/${file.id}`);
  const fileItems = (file: FileRecord): MenuItem[] => [
    { label: 'Open', run: () => open(file) },
    { label: 'Open in new tab', run: () => window.open(`/editor/${file.id}`, '_blank', 'noopener') },
    'separator',
    {
      label: 'Copy link',
      run: () => copyLink(filePath(file.id)),
    },
    ...(file.ownerId === user.id
      ? [{ label: 'Share and access…', run: () => setSharing(file.id) }]
      : []),
    'separator',
    { label: 'Rename', run: () => setRenaming(file.id) },
    { label: 'Delete…', danger: true, run: () => setDeleting(file) },
  ];

  const itemProps = (file: FileRecord) => ({
    tabIndex: 0,
    'aria-label': `${file.name}, design file${file.isPrivate ? ', private' : ''}`,
    onClick: () => setSelected(file.id),
    onDoubleClick: () => renaming !== file.id && open(file),
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault();
      setSelected(file.id);
      openMenuAt(event.clientX, event.clientY, fileItems(file), true);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === 'Enter') open(file);
      else if (event.key === 'F2') setRenaming(file.id);
      else if (event.key === 'Delete' || event.key === 'Backspace') setDeleting(file);
      else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        const box = event.currentTarget.getBoundingClientRect();
        openMenuAt(box.left + 48, box.top + 48, fileItems(file), true);
      } else return;
      event.preventDefault();
    },
  });
  const nameOf = (file: FileRecord) =>
    renaming === file.id ? (
      <RenameInput
        className="fcard__rename"
        label="File name"
        value={file.name}
        onDone={(name) => void rename(file, name)}
      />
    ) : (
      <span className="fcard__name">{file.name}</span>
    );
  const owner = <Avatar name={user.name} color={personColor(user.id)} className="avatar--sm" />;

  let content: ReactNode;
  if (failure)
    content = (
      <div className="fb-empty" role="alert">
        <Icon name="circle-alert" />
        <div>{failure}</div>
        <button className="btn btn--secondary btn--md" type="button" onClick={load}>
          Try again
        </button>
      </div>
    );
  else if (!files) content = <div className="fb-empty">Loading files…</div>;
  else if (shown.length === 0)
    content = (
      <div className="fb-empty">
        <Icon name="file" />
        <div>{query ? `No files match “${query}”.` : 'No files yet. Create one to start designing.'}</div>
      </div>
    );
  else if (layout === 'grid')
    content = (
      <div className="card-grid">
        {shown.map((file) => (
          <article
            key={file.id}
            className={`fcard${selected === file.id ? ' is-selected' : ''}`}
            {...itemProps(file)}
          >
            <div className="fcard__thumb">
              <Thumbnail file={file} />
            </div>
            <div className="fcard__info">
              <span className="ftype" aria-hidden="true">
                <Icon name="pen-tool" />
              </span>
              <div className="fcard__text">
                {nameOf(file)}
                <span className="fcard__meta">Edited {timeAgo(file.updatedAt)}</span>
              </div>
              {file.isPrivate && <PrivateMark />}
              {owner}
            </div>
          </article>
        ))}
      </div>
    );
  else
    content = (
      <table className="flist" aria-label="Files">
        <thead>
          <tr>
            <th>Name</th>
            <th>Last modified</th>
            <th className="col-hide-sm">Created</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((file) => (
            <tr
              key={file.id}
              className={`row${selected === file.id ? ' is-selected' : ''}`}
              {...itemProps(file)}
            >
              <td className="name">
                <div className="namecell">
                  <span className="mini">
                    <Thumbnail file={file} />
                  </span>
                  <span className="ftype" aria-hidden="true">
                    <Icon name="pen-tool" />
                  </span>
                  {nameOf(file)}
                  {file.isPrivate && <PrivateMark />}
                </div>
              </td>
              <td>{timeAgo(file.updatedAt)}</td>
              <td className="col-hide-sm">{timeAgo(file.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  const layoutButton = (value: Layout, icon: 'layout-grid' | 'list', label: string) => (
    <button
      type="button"
      aria-label={label}
      aria-pressed={layout === value}
      data-tip={label}
      onClick={() => {
        localStorage.setItem(LAYOUT_KEY, value);
        setLayout(value);
      }}
    >
      <Icon name={icon} />
    </button>
  );
  return (
    <Workspace
      crumb="Recents"
      page="files"
      search={{ value: query, onChange: setQuery }}
      actions={
        <button className="btn btn--primary btn--md" type="button" onClick={() => void createFile()}>
          <Icon name="plus" />
          Create
        </button>
      }
    >
      <div className="fb-tabbar">
        <div className="tabs tabs--lg" role="tablist" aria-label="Files">
          <button className="tab" role="tab" type="button" aria-selected="true">
            {query ? `Results for “${query}”` : 'Your files'}
          </button>
        </div>
        <div className="fb-filters">
          <button
            className="select select--outline"
            type="button"
            aria-haspopup="menu"
            aria-label={`Sort by: ${sort}`}
            onClick={(event) =>
              toggleMenu(
                event.currentTarget,
                [
                  { heading: 'Sort by' },
                  ...(['Last modified', 'Alphabetical'] as const).map((choice) => ({
                    label: choice,
                    checked: sort === choice,
                    run: () => setSort(choice),
                  })),
                ],
                { placement: 'bottom-end' },
              )
            }
          >
            <span>{sort}</span>
            <Icon name="chevron-down" />
          </button>
          <div className="view-toggle" role="group" aria-label="Layout">
            {layoutButton('grid', 'layout-grid', 'Grid view')}
            {layoutButton('list', 'list', 'List view')}
          </div>
        </div>
      </div>
      {content}
      {sharing && (
        <ShareDialog
          fileId={sharing}
          onClose={() => setSharing(undefined)}
          onAccess={({ isPrivate }) =>
            setFiles((all) => all?.map((file) => (file.id === sharing ? { ...file, isPrivate } : file)))
          }
        />
      )}
      {deleting && (
        <Dialog
          title="Delete file"
          onClose={() => setDeleting(undefined)}
          footer={
            <>
              <button
                className="btn btn--secondary btn--md"
                type="button"
                onClick={() => setDeleting(undefined)}
              >
                Cancel
              </button>
              <button
                className="btn btn--danger btn--md"
                type="button"
                onClick={() => void remove(deleting)}
              >
                Delete
              </button>
            </>
          }
        >
          “{deleting.name}” and everything in it will be deleted for everyone. This cannot be undone.
        </Dialog>
      )}
    </Workspace>
  );
}
