import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api, errorMessage, send, type FileRecord } from '../app/api.js';
import { copyLink } from '../app/links.js';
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
import {
  arrange,
  forgetOpened,
  KIND_NAMES,
  listRecents,
  ownEntry,
  recentEntry,
  type Entry,
  type Order,
  type RecentRecord,
} from './recents.js';
import { timeAgo } from './relative-time.js';
import { Workspace } from './Workspace.js';

type Layout = 'grid' | 'list';
type Tab = 'viewed' | 'own';
const TAB_NAMES: Record<Tab, string> = { viewed: 'Recently viewed', own: 'Your files' };
const LAYOUT_KEY = 'ds-files-layout';

const sortName = (order: Order, tab: Tab) =>
  order === 'name' ? 'Alphabetical' : tab === 'viewed' ? 'Last viewed' : 'Last modified';

function Thumbnail({ src }: { src: string | undefined }) {
  const [missing, setMissing] = useState<string>();
  if (!src || missing === src) return null;
  return (
    <img
      className="thumb"
      src={src}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setMissing(src)}
    />
  );
}

function KindBadge({ kind }: Pick<Entry, 'kind'>) {
  return (
    <span className={`ftype${kind === 'psd' ? ' ftype--psd' : ''}`} aria-hidden="true">
      <Icon name={kind === 'psd' ? 'layers' : 'pen-tool'} />
    </span>
  );
}

export function FilesPage() {
  const user = useAppStore((state) => state.user)!;
  const [content, setContent] = useState<{ files: FileRecord[]; recents: RecentRecord[] }>();
  const [failure, setFailure] = useState<string>();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('viewed');
  const [order, setOrder] = useState<Order>('time');
  const [layout, setLayout] = useState<Layout>(
    localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid',
  );
  const [selected, setSelected] = useState<string>();
  const [renaming, setRenaming] = useState<string>();
  const [deleting, setDeleting] = useState<FileRecord>();
  const [sharing, setSharing] = useState<string>();

  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    setFailure(undefined);
    Promise.all([api<FileRecord[]>('/api/files'), listRecents()]).then(
      ([files, recents]) => mine === round.current && setContent({ files, recents }),
      (error) => mine === round.current && setFailure(errorMessage(error)),
    );
  };
  useEffect(() => {
    load();
    // Files are often opened in another tab of the browser, and then somebody comes back here.
    const lookAgain = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', lookAgain);
    return () => document.removeEventListener('visibilitychange', lookAgain);
  }, []);

  const shownIn = useMemo(() => {
    const { files = [], recents = [] } = content ?? {};
    const own = files.map((file) => ownEntry(file, user));
    const viewed = recents.map((record) => recentEntry(record, user.id));
    return { own: arrange(own, query, order), viewed: arrange(viewed, query, order) };
  }, [content, query, order, user]);
  const shown = shownIn[tab];
  const otherTab: Tab = tab === 'own' ? 'viewed' : 'own';

  const change = (id: string, next: Partial<FileRecord>) => {
    const apply = <T extends { id: string }>(entry: T): T =>
      entry.id === id ? { ...entry, ...next } : entry;
    setContent((all) => all && { files: all.files.map(apply), recents: all.recents.map(apply) });
  };
  const rename = async (file: FileRecord, name: string | undefined) => {
    setRenaming(undefined);
    if (!name) return;
    change(file.id, { name });
    try {
      change(file.id, await send<FileRecord>('PATCH', `/api/files/${file.id}`, { name }));
    } catch (error) {
      change(file.id, { name: file.name });
      showToast(errorMessage(error));
    }
  };
  const remove = async (file: FileRecord) => {
    setDeleting(undefined);
    try {
      await send('DELETE', `/api/files/${file.id}`);
      const isLeft = ({ id }: { id: string }) => id !== file.id;
      setContent(
        (all) => all && { files: all.files.filter(isLeft), recents: all.recents.filter(isLeft) },
      );
      showToast(`“${file.name}” deleted`);
    } catch (error) {
      showToast(errorMessage(error));
    }
  };
  const forget = async (entry: Entry) => {
    try {
      await forgetOpened(entry);
      setContent(
        (all) => all && { ...all, recents: all.recents.filter(({ id }) => id !== entry.id) },
      );
      showToast(`“${entry.name}” removed from recents`);
    } catch (error) {
      showToast(errorMessage(error));
    }
  };
  const open = ({ path }: Entry) => navigate(path);
  const itemsOf = (entry: Entry): MenuItem[] => {
    const { own, path } = entry;
    return [
      { label: 'Open', run: () => open(entry) },
      { label: 'Open in new tab', run: () => window.open(path, '_blank', 'noopener') },
      'separator',
      { label: 'Copy link', run: () => copyLink(path) },
      ...(tab === 'viewed'
        ? [{ label: 'Remove from recents', run: () => void forget(entry) }]
        : []),
      ...(own
        ? ([
            { label: 'Share and access…', run: () => setSharing(own.id) },
            'separator',
            { label: 'Rename', run: () => setRenaming(own.id) },
            { label: 'Delete…', danger: true, run: () => setDeleting(own) },
          ] satisfies MenuItem[])
        : []),
    ];
  };

  const itemProps = (entry: Entry) => ({
    tabIndex: 0,
    'aria-label': [
      entry.name,
      entry.kind === 'psd' ? 'Photoshop file' : 'design file',
      ...(entry.own?.isPrivate ? ['private'] : []),
    ].join(', '),
    onClick: () => setSelected(entry.id),
    onDoubleClick: () => renaming !== entry.id && open(entry),
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault();
      setSelected(entry.id);
      openMenuAt(event.clientX, event.clientY, itemsOf(entry), true);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      const { own } = entry;
      if (event.key === 'Enter') open(entry);
      else if (event.key === 'F2' && own) setRenaming(own.id);
      else if ((event.key === 'Delete' || event.key === 'Backspace') && own) setDeleting(own);
      else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        const box = event.currentTarget.getBoundingClientRect();
        openMenuAt(box.left + 48, box.top + 48, itemsOf(entry), true);
      } else return;
      event.preventDefault();
    },
  });
  const nameOf = ({ id, name, own }: Entry) =>
    own && renaming === id ? (
      <RenameInput
        className="fcard__rename"
        label="File name"
        value={name}
        onDone={(next) => void rename(own, next)}
      />
    ) : (
      <span className="fcard__name">{name}</span>
    );
  const makerOf = ({ maker }: Entry) => (maker?.id === user.id ? 'you' : maker?.name);

  let list: ReactNode;
  // What is there already stays when looking again did not work.
  if (failure && !content)
    list = (
      <div className="fb-empty" role="alert">
        <Icon name="circle-alert" />
        <div>{failure}</div>
        <button className="btn btn--secondary btn--md" type="button" onClick={load}>
          Try again
        </button>
      </div>
    );
  else if (!content) list = <div className="fb-empty">Loading files…</div>;
  else if (shown.length === 0)
    list = (
      <div className="fb-empty">
        <Icon name="file" />
        <div>
          {query
            ? `No files match “${query}” in ${TAB_NAMES[tab]}.`
            : tab === 'viewed'
              ? 'Files you open appear here, also those that others share with you.'
              : 'No files yet. Create one to start designing.'}
        </div>
        {shownIn[otherTab].length > 0 && (
          <button
            className="btn btn--secondary btn--md"
            type="button"
            onClick={() => setTab(otherTab)}
          >
            Look in {TAB_NAMES[otherTab]}
          </button>
        )}
      </div>
    );
  else if (layout === 'grid')
    list = (
      <div className="card-grid">
        {shown.map((entry) => (
          <article
            key={entry.id}
            className={`fcard${selected === entry.id ? ' is-selected' : ''}`}
            {...itemProps(entry)}
          >
            <div className="fcard__thumb">
              <Thumbnail src={entry.picture} />
            </div>
            <div className="fcard__info">
              <KindBadge kind={entry.kind} />
              <div className="fcard__text">
                {nameOf(entry)}
                {tab === 'viewed' && (
                  <span className="fcard__meta">
                    {KIND_NAMES[entry.kind]}
                    {entry.maker && ` by ${makerOf(entry)}`}
                  </span>
                )}
                <span className="fcard__meta">
                  {tab === 'viewed' ? 'Viewed' : 'Edited'} {timeAgo(entry.time)}
                </span>
              </div>
              {entry.own?.isPrivate && <PrivateMark />}
              {entry.maker && (
                <Avatar
                  name={entry.maker.name}
                  color={personColor(entry.maker.id)}
                  className="avatar--sm"
                />
              )}
            </div>
          </article>
        ))}
      </div>
    );
  else
    list = (
      <table className="flist" aria-label="Files">
        <thead>
          <tr>
            <th>Name</th>
            <th>{sortName('time', tab)}</th>
            {tab === 'viewed' ? (
              <>
                <th className="col-hide-sm">Kind</th>
                <th className="col-hide-sm">Made by</th>
              </>
            ) : (
              <th className="col-hide-sm">Created</th>
            )}
          </tr>
        </thead>
        <tbody>
          {shown.map((entry) => (
            <tr
              key={entry.id}
              className={`row${selected === entry.id ? ' is-selected' : ''}`}
              {...itemProps(entry)}
            >
              <td className="name">
                <div className="namecell">
                  <span className="mini">
                    <Thumbnail src={entry.picture} />
                  </span>
                  <KindBadge kind={entry.kind} />
                  {nameOf(entry)}
                  {entry.own?.isPrivate && <PrivateMark />}
                </div>
              </td>
              <td>{timeAgo(entry.time)}</td>
              {tab === 'viewed' ? (
                <>
                  <td className="col-hide-sm">{KIND_NAMES[entry.kind]}</td>
                  <td className="col-hide-sm">{makerOf(entry)}</td>
                </>
              ) : (
                <td className="col-hide-sm">{timeAgo(entry.own!.createdAt)}</td>
              )}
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
          {(['viewed', 'own'] as const).map((value) => (
            <button
              key={value}
              className="tab"
              role="tab"
              type="button"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
            >
              {TAB_NAMES[value]}
            </button>
          ))}
        </div>
        <div className="fb-filters">
          <button
            className="select select--outline"
            type="button"
            aria-haspopup="menu"
            aria-label={`Sort by: ${sortName(order, tab)}`}
            onClick={(event) =>
              toggleMenu(
                event.currentTarget,
                [
                  { heading: 'Sort by' },
                  ...(['time', 'name'] as const).map((choice) => ({
                    label: sortName(choice, tab),
                    checked: order === choice,
                    run: () => setOrder(choice),
                  })),
                ],
                { placement: 'bottom-end' },
              )
            }
          >
            <span>{sortName(order, tab)}</span>
            <Icon name="chevron-down" />
          </button>
          <div className="view-toggle" role="group" aria-label="Layout">
            {layoutButton('grid', 'layout-grid', 'Grid view')}
            {layoutButton('list', 'list', 'List view')}
          </div>
        </div>
      </div>
      {list}
      {sharing && (
        <ShareDialog
          fileId={sharing}
          onClose={() => setSharing(undefined)}
          onAccess={({ isPrivate }) => change(sharing, { isPrivate })}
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
