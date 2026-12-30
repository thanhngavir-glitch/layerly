import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import { NO_LIBRARY_CHANGES } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { timeAgo } from '../../files/relative-time.js';
import { Workspace } from '../../files/Workspace.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { DeleteDialog, NewFolderDialog } from './dialogs.js';
import { hasFiles, startPsdDrag } from './drag.js';
import { FolderCards } from './FolderCards.js';
import {
  counted,
  createFolder,
  download,
  fileUrl,
  folderPath,
  formatBytes,
  LIBRARY_PATH,
  openFolder,
  PSD_ENDINGS,
  retryFile,
  viewerPath,
  type FolderContent,
  type PsdFile,
  type PsdFolder,
} from './library.js';
import { useLiveReload } from './live-updates.js';
import { useMoving } from './moving.js';
import { cardProps, copyLink, EmptyState, LoadFailure, MoreButton } from './parts.js';
import { NOTHING, select, toggle, type Selection } from './selection.js';
import { byFolderName } from './tree.js';
import {
  droppedFiles,
  editItems,
  EditingNote,
  linkFolder,
  LinkChip,
  pickUploads,
} from '../psd-sync/index.js';
import { EffectsChip } from '../psd-effects/EffectsChip.js';
import { CommentsChip } from '../psd-review/CommentCount.js';
import { uploads } from './UploadHost.js';

type Layout = 'grid' | 'list';
type Sort = 'Last added' | 'Alphabetical' | 'Size';
const SORTS: Sort[] = ['Last added', 'Alphabetical', 'Size'];
const LAYOUT_KEY = 'ds-psd-layout';

const byName = (a: PsdFile, b: PsdFile) =>
  a.name.localeCompare(b.name, undefined, { numeric: true });
const ORDER: Record<Sort, (a: PsdFile, b: PsdFile) => number> = {
  'Last added': (a, b) => b.createdAt.localeCompare(a.createdAt) || byName(a, b),
  Alphabetical: byName,
  Size: (a, b) => b.size - a.size,
};

/** The folders and the Photoshop files in one folder. */
export function FolderPage({ folderId }: { folderId: string }) {
  const [content, setContent] = useState<FolderContent>();
  const [failure, setFailure] = useState<{ text: string; isGone: boolean }>();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('Last added');
  const [layout, setLayout] = useState<Layout>(
    localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid',
  );
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const [deleting, setDeleting] = useState<PsdFile>();
  const [isDropping, setDropping] = useState(false);
  /** The folder on this page that would take what is being dragged. */
  const [target, setTarget] = useState<PsdFolder>();
  const [isCreating, setCreating] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    openFolder(folderId).then(
      (answer) => {
        if (mine !== round.current) return;
        setContent(answer);
        setFailure(undefined);
      },
      (error) => {
        if (mine !== round.current) return;
        const isGone = error instanceof ApiError && error.status === 404;
        if (isGone) setContent(undefined);
        setFailure({
          text: isGone
            ? 'This folder was deleted, or the link is not complete.'
            : errorMessage(error),
          isGone,
        });
      },
    );
  };
  // The cards of the folders show what is in them, at every depth.
  useLiveReload(load, folderId, [folderId, ...(content?.below ?? [])]);
  const moving = useMoving(folderId, () => {
    setSelection(NOTHING);
    load();
  });

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    const found = (content?.psds ?? []).filter(({ name }) => name.toLowerCase().includes(text));
    return found.sort(ORDER[sort]);
  }, [content, query, sort]);
  const folders = useMemo(() => {
    const text = query.trim().toLowerCase();
    return (content?.folders ?? [])
      .filter(({ name }) => name.toLowerCase().includes(text))
      .sort(byFolderName);
  }, [content, query]);
  const canEdit = content?.project.role === 'editor';
  // Files that are not on the page any more do not count.
  const selected = shown.filter(({ id }) => selection.ids.has(id));
  const isSelected = ({ id }: PsdFile) => selection.ids.has(id);
  const showName = (id: string, name: string) =>
    setContent(
      (now) =>
        now && {
          ...now,
          folders: now.folders.map((folder) => (folder.id === id ? { ...folder, name } : folder)),
        },
    );

  const open = (file: PsdFile) => navigate(viewerPath(file.id));
  const openDesign = async (file: PsdFile, isCopy = false) => {
    showToast(isCopy ? `Copying ${file.name} to a design file…` : `Opening ${file.name} as a design file…`);
    try {
      // Drawing layers takes a lot of code that this page does not need for anything else.
      const designs = await import('../psd-design/open-design.js');
      const path = await (isCopy ? designs.copyFileToDesign : designs.openDesign)(file);
      // The person may have gone somewhere else in the meantime.
      if (window.location.pathname === folderPath(folderId)) navigate(path);
    } catch (error) {
      showToast(errorMessage(error));
    }
  };
  const retry = (file: PsdFile) =>
    void retryFile(file.id).catch((error) => showToast(errorMessage(error)));
  const actionsOf = (file: PsdFile) => {
    const mayEdit = file.role === 'editor';
    const again: MenuItem = { label: 'Process again', run: () => retry(file) };
    // What is done to one of the selected files is meant for all of them.
    const meant = isSelected(file) ? selected : [file];
    const several: MenuItem[] = [
      { label: `Move ${counted(meant.length, 'file')} to…`, run: () => moving.ask(meant) },
    ];
    const change: MenuItem[] = [
      'separator',
      { label: 'Move to…', run: () => moving.ask([file]) },
      { label: 'Delete…', danger: true, run: () => setDeleting(file) },
    ];
    return {
      open: () => open(file),
      select: (event?: MouseEvent) => {
        if (!event && isSelected(file)) return;
        const order = shown.map(({ id }) => id);
        setSelection((now) => select(now, file.id, order, event));
      },
      toggle: () => setSelection((now) => toggle(now, file.id)),
      menu: (): MenuItem[] => [
        { label: 'Open', run: () => open(file) },
        ...(file.status === 'ready'
          ? [
              { label: 'Open as design file', run: () => void openDesign(file) },
              { label: 'Copy to a new design file', run: () => void openDesign(file, true) },
            ]
          : []),
        ...(mayEdit ? editItems(file, content!.project.name) : []),
        { label: 'Download original', run: () => download(fileUrl(file, 'original')) },
        ...(mayEdit ? [] : editItems(file, content!.project.name)),
        { label: 'Copy link', run: () => copyLink(viewerPath(file.id)) },
        ...(mayEdit && file.status === 'failed' ? [again] : []),
        ...(mayEdit ? change : []),
      ],
      ...(mayEdit && meant.length > 1 && { menu: () => several }),
      ...(mayEdit && { remove: () => setDeleting(file) }),
    };
  };

  const dragProps = (file: PsdFile) =>
    file.role === 'editor' && {
      draggable: true,
      onDragStart: (event: DragEvent) => {
        if (!isSelected(file)) setSelection({ ids: new Set([file.id]), start: file.id });
        startPsdDrag(event, isSelected(file) ? selected : [file]);
      },
    };
  const dropPsds = (ids: string[], folder: PsdFolder) => {
    const files = content?.psds.filter(({ id }) => ids.includes(id)) ?? [];
    if (files.length > 0) moving.drop(files, folder);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const { target: element, key } = event;
    if (!(element instanceof HTMLElement) || !element.closest('.fb-content')) return;
    if (element.closest('input, [role=dialog], [role=menu]')) return;
    if (key === 'Escape' && selected.length > 0) setSelection(NOTHING);
    else if (key.toLowerCase() === 'a' && (event.metaKey || event.ctrlKey))
      setSelection({ ids: new Set(shown.map(({ id }) => id)), start: shown[0]?.id });
    else return;
    event.preventDefault();
  };

  const add = (files: Parameters<typeof uploads.add>[0]) => uploads.add(files, folderId);
  const upload = () => {
    const picking = pickUploads();
    if (picking) picking.then(add, (error) => showToast(errorMessage(error)));
    else picker.current?.click();
  };
  const dropProps = {
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDropping(content !== undefined);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
    },
    // A folder on the page keeps what is dropped on it to itself.
    onDropCapture: () => setDropping(false),
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Without this the browser would leave the page and open the file.
      event.preventDefault();
      if (canEdit) void droppedFiles(event.dataTransfer).then(add);
      else if (content) showToast(NO_LIBRARY_CHANGES);
    },
  };

  let list: ReactNode;
  if (failure && !content)
    list = failure.isGone ? (
      <EmptyState icon="folder" isProblem>
        <div>{failure.text}</div>
        <button
          className="btn btn--secondary btn--md"
          type="button"
          onClick={() => navigate(LIBRARY_PATH)}
        >
          Back to the library
        </button>
      </EmptyState>
    ) : (
      <LoadFailure text={failure.text} onRetry={load} />
    );
  else if (!content) list = <div className="fb-empty">Loading files…</div>;
  else if (shown.length === 0 && folders.length > 0) list = null;
  else if (shown.length === 0)
    list = (
      <EmptyState icon={query ? 'search' : 'upload'}>
        <div>
          {query
            ? `Nothing here matches “${query}”.`
            : canEdit
              ? 'Drop PSD or PSB files here, or use Upload.'
              : 'No files yet.'}
        </div>
      </EmptyState>
    );
  else if (layout === 'grid')
    list = (
      <div className="card-grid">
        {shown.map((file) => {
          const actions = actionsOf(file);
          return (
            <article
              key={file.id}
              className={`fcard${isSelected(file) ? ' is-selected' : ''}`}
              aria-label={`${file.name}, Photoshop file`}
              data-status={file.status}
              {...cardProps(actions)}
              {...dragProps(file)}
            >
              <div className="fcard__thumb">
                <Picture file={file} />
              </div>
              <div className="fcard__info">
                <PsdBadge />
                <div className="fcard__text">
                  <span className="fcard__name">{file.name}</span>
                  <span className="fcard__meta">{factsOf(file)}</span>
                  <span className="fcard__work">
                    <EditingNote psd={file} />
                    <LinkChip psdId={file.id} />
                    <CommentsChip psd={file} />
                    <EffectsChip psd={file} />
                  </span>
                </div>
                <MoreButton name={file.name} items={actions.menu} />
              </div>
            </article>
          );
        })}
      </div>
    );
  else
    list = (
      <table className="flist" aria-label="Photoshop files">
        <thead>
          <tr>
            <th>Name</th>
            <th>Status</th>
            <th>Size</th>
            <th className="col-hide-sm">Dimensions</th>
            <th className="col-hide-sm">Layers</th>
            <th className="col-hide-sm">Added</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((file) => {
            const actions = actionsOf(file);
            return (
              <tr
                key={file.id}
                className={`row${isSelected(file) ? ' is-selected' : ''}`}
                aria-label={`${file.name}, Photoshop file`}
                data-status={file.status}
                {...cardProps(actions)}
                {...dragProps(file)}
              >
                <td className="name">
                  <div className="namecell">
                    <span className="mini">
                      {file.status === 'ready' && <Picture file={file} />}
                    </span>
                    <PsdBadge />
                    <span className="fcard__name">{file.name}</span>
                  </div>
                </td>
                <td>
                  <span className="fcard__work">
                    <Status file={file} />
                    <EditingNote psd={file} />
                    <LinkChip psdId={file.id} />
                    <CommentsChip psd={file} />
                    <EffectsChip psd={file} />
                  </span>
                </td>
                <td>{formatBytes(file.size)}</td>
                <td className="col-hide-sm">{file.width && `${file.width} × ${file.height}`}</td>
                <td className="col-hide-sm">{file.layerCount}</td>
                <td className="col-hide-sm">{timeAgo(file.createdAt)}</td>
                <td>
                  <MoreButton name={file.name} items={actions.menu} />
                </td>
              </tr>
            );
          })}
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
    <div
      className={`drop-area${isDropping && canEdit && !target ? ' is-dropping' : ''}`}
      onKeyDown={onKeyDown}
      {...dropProps}
    >
      <Workspace
        crumb={content?.project.name ?? 'Folder'}
        parent={[
          { label: 'PSD Library', path: LIBRARY_PATH },
          ...(content?.path ?? []).map(({ id, name }) => ({ label: name, path: folderPath(id) })),
        ]}
        page="psd"
        search={{ value: query, onChange: setQuery }}
        actions={
          canEdit && (
            <>
              <input
                ref={picker}
                type="file"
                accept={PSD_ENDINGS}
                multiple
                hidden
                aria-label="Photoshop files"
                onChange={(event) => {
                  add(event.target.files ?? []);
                  // The same file can be picked again.
                  event.target.value = '';
                }}
              />
              <button
                className="btn btn--secondary btn--md"
                type="button"
                onClick={() => setCreating(true)}
              >
                <Icon name="folder-plus" />
                New folder
              </button>
              <button
                className="btn btn--secondary btn--md"
                type="button"
                data-tip="Files in a folder on this computer follow this folder"
                onClick={() => void linkFolder(folderId, content.project.name)}
              >
                <Icon name="link" />
                Link a folder
              </button>
              <button className="btn btn--primary btn--md" type="button" onClick={upload}>
                <Icon name="upload" />
                Upload
              </button>
            </>
          )
        }
      >
        {content && (
          <div className="fb-tabbar">
            <div className="fb-count" role="status">
              {selected.length > 1
                ? `${counted(selected.length, 'file')} selected`
                : query
                  ? `Results for “${query}”`
                  : contentOf(content)}
            </div>
            {canEdit && selected.length > 1 && (
              <div className="fb-filters">
                <button
                  className="btn btn--secondary btn--md"
                  type="button"
                  onClick={() => moving.ask(selected)}
                >
                  Move to…
                </button>
                <button
                  className="btn btn--secondary btn--md"
                  type="button"
                  onClick={() => setSelection(NOTHING)}
                >
                  Clear selection
                </button>
              </div>
            )}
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
                      ...SORTS.map((choice) => ({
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
        )}
        {folders.length > 0 && (
          <section className="psd-folders" aria-label="Folders">
            <FolderCards
              folders={folders}
              onRename={showName}
              onDeleted={load}
              onDropPsds={dropPsds}
              onTarget={setTarget}
            />
          </section>
        )}
        {list}
      </Workspace>
      {isDropping && (
        <div className={`drop-hint${canEdit ? '' : ' is-refused'}`}>
          {canEdit
            ? `Drop to upload to “${(target ?? content?.project)?.name}”`
            : NO_LIBRARY_CHANGES}
        </div>
      )}
      {moving.dialogs}
      {isCreating && canEdit && (
        <NewFolderDialog
          onClose={() => setCreating(false)}
          onCreate={async (name) => {
            const folder = await createFolder(name, folderId);
            navigate(folderPath(folder.id));
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          kind="file"
          item={deleting}
          onClose={() => setDeleting(undefined)}
          onDeleted={load}
        />
      )}
    </div>
  );
}

function contentOf({ folders, psds }: FolderContent): string {
  const files = counted(psds.length, 'file');
  return folders.length > 0 ? `${counted(folders.length, 'folder')} · ${files}` : files;
}

function PsdBadge() {
  return (
    <span className="ftype ftype--psd" aria-hidden="true">
      <Icon name="layers" />
    </span>
  );
}

function factsOf(file: PsdFile): string {
  if (file.status === 'failed') return file.error ?? 'This file cannot be shown.';
  const size = formatBytes(file.size);
  if (file.status !== 'ready') return size;
  return `${file.width} × ${file.height} · ${counted(file.layerCount ?? 0, 'layer')} · ${size}`;
}

const STATUS = {
  queued: 'Waiting to be processed',
  processing: 'Processing…',
  ready: 'Ready',
  failed: 'Failed',
};

function Status({ file }: { file: PsdFile }) {
  return (
    <span className={`psd-status is-${file.status}`} data-tip={file.error ?? undefined}>
      {file.status === 'processing' && <span className="spinner" aria-hidden="true" />}
      {file.status === 'failed' && <Icon name="triangle-alert" />}
      {STATUS[file.status]}
    </span>
  );
}

/** The picture, or why there is none yet. */
function Picture({ file }: { file: PsdFile }) {
  if (file.status !== 'ready') return <Status file={file} />;
  return (
    <img
      className="thumb"
      src={fileUrl(file, 'thumbnail')}
      alt=""
      draggable={false}
      loading="lazy"
    />
  );
}
