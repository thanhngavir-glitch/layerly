import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import { NO_LIBRARY_CHANGES } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { timeAgo } from '../../files/relative-time.js';
import { Workspace } from '../../files/Workspace.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../../ui/Menu.js';
import { showToast } from '../../ui/Toast.js';
import { DeleteDialog } from './dialogs.js';
import {
  counted,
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
} from './library.js';
import { useLiveReload } from './live-updates.js';
import { cardProps, copyLink, EmptyState, LoadFailure, MoreButton } from './parts.js';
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

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/** The Photoshop files in one folder. */
export function FolderPage({ folderId }: { folderId: string }) {
  const [content, setContent] = useState<FolderContent>();
  const [failure, setFailure] = useState<{ text: string; isGone: boolean }>();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('Last added');
  const [layout, setLayout] = useState<Layout>(
    localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid',
  );
  const [selected, setSelected] = useState<string>();
  const [deleting, setDeleting] = useState<PsdFile>();
  const [isDropping, setDropping] = useState(false);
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
  useLiveReload(load, folderId, folderId);

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    const found = (content?.psds ?? []).filter(({ name }) => name.toLowerCase().includes(text));
    return found.sort(ORDER[sort]);
  }, [content, query, sort]);
  const canEdit = content?.project.role === 'editor';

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
    const change: MenuItem[] = [
      'separator',
      { label: 'Delete…', danger: true, run: () => setDeleting(file) },
    ];
    return {
      open: () => open(file),
      select: () => setSelected(file.id),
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
      ...(mayEdit && { remove: () => setDeleting(file) }),
    };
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
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Without this the browser would leave the page and open the file.
      event.preventDefault();
      setDropping(false);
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
  else if (shown.length === 0)
    list = (
      <EmptyState icon={query ? 'search' : 'upload'}>
        <div>
          {query
            ? `No files match “${query}”.`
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
              className={`fcard${selected === file.id ? ' is-selected' : ''}`}
              aria-label={`${file.name}, Photoshop file`}
              data-status={file.status}
              {...cardProps(actions)}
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
                className={`row${selected === file.id ? ' is-selected' : ''}`}
                aria-label={`${file.name}, Photoshop file`}
                data-status={file.status}
                {...cardProps(actions)}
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
    <div className={`drop-area${isDropping && canEdit ? ' is-dropping' : ''}`} {...dropProps}>
      <Workspace
        crumb={content?.project.name ?? 'Folder'}
        parent={{ label: 'PSD Library', path: LIBRARY_PATH }}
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
              {query ? `Results for “${query}”` : counted(content.psds.length, 'file')}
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
        {list}
      </Workspace>
      {isDropping && (
        <div className={`drop-hint${canEdit ? '' : ' is-refused'}`}>
          {canEdit ? `Drop to upload to “${content?.project.name}”` : NO_LIBRARY_CHANGES}
        </div>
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
