import { formatKeys } from '@design-studio/editor-engine';
import { useState } from 'react';
import { errorMessage, send, type FileRecord } from '../app/api.js';
import { navigate } from '../app/router.js';
import { useAppStore } from '../app/store.js';
import { DesignSearch } from '../features/design-search/index.js';
import { AssetsPanel } from '../features/psd-design/index.js';
import { Icon } from '../ui/Icon.js';
import { copyName } from '../ui/copy-text.js';
import { toggleMenu, type MenuItem } from '../ui/Menu.js';
import { RenameInput } from '../ui/RenameInput.js';
import { showToast } from '../ui/Toast.js';
import { useSignal } from '../ui/use-signal.js';
import { LayersSection } from './LayersSection.js';
import { copyLinkItem } from './menus.js';
import { PagesSection } from './PagesSection.js';
import type { EditorSession } from './session.js';

type LeftPanelProps = {
  session: EditorSession;
  file: FileRecord;
  onRename: (file: FileRecord) => void;
};

export function LeftPanel({ session, file, onRename }: LeftPanelProps) {
  const { leftView } = useSignal(session.layout);
  return (
    <aside className="lp" aria-label="Pages and layers">
      <FileHead session={session} file={file} onRename={onRename} />
      {leftView === 'file' && (
        <>
          <DesignSearch session={session} />
          <PagesSection session={session} />
          <LayersSection session={session} />
        </>
      )}
      {leftView === 'assets' && <AssetsPanel session={session} />}
      {leftView === 'variables' && (
        <EmptyView title="Variables" text="Variables are not available yet." />
      )}
    </aside>
  );
}

function EmptyView({ title, text }: { title: string; text: string }) {
  return (
    <section aria-label={title}>
      <div className="sec-head">
        <span className="title">{title}</span>
      </div>
      <p className="ps__hint">{text}</p>
    </section>
  );
}

const STATUS = {
  connecting: { label: 'Connecting…', tip: 'Connecting to the server' },
  offline: { label: 'Offline', tip: 'Your changes are kept here and saved when you are back online' },
  saving: { label: 'Saving…', tip: 'Sending your last changes' },
  saved: { label: 'Saved', tip: 'All changes are saved' },
};

function FileHead({ session, file, onRename }: LeftPanelProps) {
  const status = useSignal(session.status);
  const user = useAppStore((state) => state.user);
  const [isRenaming, setRenaming] = useState(false);
  const canRename = file.ownerId === user?.id;

  const rename = async (name: string | undefined) => {
    setRenaming(false);
    session.focusCanvas();
    if (!name) return;
    onRename({ ...file, name });
    try {
      onRename(await send<FileRecord>('PATCH', `/api/files/${file.id}`, { name }));
    } catch (error) {
      onRename(file);
      showToast(errorMessage(error));
    }
  };
  const items: MenuItem[] = [
    ...(canRename ? [{ label: 'Rename', run: () => setRenaming(true) }] : []),
    copyLinkItem(session),
    { label: 'Copy name', run: () => copyName(file.name) },
    'separator',
    { label: 'Back to files', run: () => navigate('/files') },
  ];
  return (
    <div className="file-head">
      <div className="file-head__body">
        {isRenaming ? (
          <RenameInput
            className="layer__rename file-head__rename"
            label="File name"
            value={file.name}
            onDone={(name) => void rename(name)}
          />
        ) : (
          <button
            className="file-head__name"
            type="button"
            aria-haspopup="menu"
            aria-expanded="false"
            onClick={(event) => toggleMenu(event.currentTarget, items)}
            onDoubleClick={() => canRename && setRenaming(true)}
          >
            <span>{file.name}</span>
            <Icon name="chevron-down" className="i--sm" />
          </button>
        )}
        <div className="file-head__meta">
          <span className={`sync-state is-${status}`} role="status" data-tip={STATUS[status].tip}>
            {STATUS[status].label}
          </span>
        </div>
      </div>
      <button
        className="icon-btn"
        type="button"
        aria-label="Minimize UI"
        data-tip="Minimize UI"
        data-keys={formatKeys('⇧⌘\\', session.mac)}
        onClick={() => session.changeLayout({ isLeftCollapsed: true })}
      >
        <Icon name="panel-left" />
      </button>
    </div>
  );
}
