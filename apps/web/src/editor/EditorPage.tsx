import { useEffect, useLayoutEffect, useState } from 'react';
import { api, ApiError, errorMessage, type FileRecord } from '../app/api.js';
import { NO_SUCH_FILE } from '../app/file-access.js';
import { navigate } from '../app/router.js';
import { useAppStore } from '../app/store.js';
import { PlaneLabels, SceneLink } from '../features/plane/index.js';
import { ImportCard, SaveDialogs } from '../features/psd-design/index.js';
import { ShareDialog } from '../ui/ShareDialog.js';
import { usePage } from '../ui/use-page.js';
import { useSignal } from '../ui/use-signal.js';
import { rememberOpened } from '../files/recents.js';
import { CanvasView } from './CanvasView.js';
import { CommandPalette } from './CommandPalette.js';
import { MemoryDialog, PreferencesDialog } from './EditorDialogs.js';
import { ExportDialog } from './export/ExportDialog.js';
import { LeftPanel } from './LeftPanel.js';
import { PictureUploads } from './PictureUploads.js';
import { Rail } from './Rail.js';
import { RightPanel } from './RightPanel.js';
import { EditorSession } from './session.js';
import { ShortcutsSheet } from './ShortcutsSheet.js';
import { Toolbar } from './Toolbar.js';

export default function EditorPage({ fileId }: { fileId: string }) {
  const user = useAppStore((state) => state.user)!;
  const [session, setSession] = useState<EditorSession>();
  const [file, setFile] = useState<FileRecord>();
  const [failure, setFailure] = useState<string>();
  usePage(file?.name, 'editor');

  useEffect(() => {
    let isActive = true;
    let opened: EditorSession | undefined;
    api<FileRecord>(`/api/files/${encodeURIComponent(fileId)}`)
      .then((record) => {
        if (!isActive) return;
        rememberOpened('files', record.id);
        opened = new EditorSession(record.id, user);
        setFile(record);
        setSession(opened);
      })
      .catch((error) => {
        const isGone = error instanceof ApiError && error.status === 404;
        if (isActive) setFailure(isGone ? NO_SUCH_FILE : errorMessage(error));
      });
    return () => {
      isActive = false;
      opened?.dispose();
    };
  }, [fileId, user.id]);

  if (failure) return <FileProblem text={failure} />;
  if (!session || !file) return <div className="notice">Opening file…</div>;
  return <Editor session={session} file={file} onRename={setFile} />;
}

/** What somebody is told whose last changes did not reach the server in time. */
const UNSENT = {
  none: undefined,
  kept: 'Your last changes are not saved yet. This tab keeps them, and saves them when you open the file here after it is shared again.',
  lost: 'Your last changes could not be saved.',
};

function FileProblem({ text, more }: { text: string; more?: string }) {
  return (
    <div className="notice" role="alert">
      <h1>This file cannot be opened</h1>
      <p>{text}</p>
      {more && <p>{more}</p>}
      <button className="btn btn--primary btn--md" type="button" onClick={() => navigate('/files')}>
        Back to files
      </button>
    </div>
  );
}

type EditorProps = {
  session: EditorSession;
  file: FileRecord;
  onRename: (file: FileRecord) => void;
};

function Editor({ session, file, onRename }: EditorProps) {
  const layout = useSignal(session.layout);
  const failure = useSignal(session.failure);
  const { controller } = session;
  const colorProfile = useColorProfile(session);
  const background = usePageBackground(session);

  useLayoutEffect(() => {
    const { classList } = document.body;
    classList.toggle('ui-hidden', layout.isUiHidden);
    classList.toggle('lp-collapsed', layout.isLeftCollapsed);
    return () => classList.remove('ui-hidden', 'lp-collapsed');
  }, [layout.isUiHidden, layout.isLeftCollapsed]);
  useEffect(() => {
    if (failure === 'unauthorized') useAppStore.getState().setUser(null);
  }, [failure]);

  if (failure === 'not-found')
    return <FileProblem text={NO_SUCH_FILE} more={UNSENT[session.unsent]} />;
  const close = () => {
    session.changeLayout({ dialog: undefined });
    session.focusCanvas();
  };
  return (
    <div className="app">
      <Rail session={session} />
      <LeftPanel session={session} file={file} onRename={onRename} />
      <main className="stage" style={{ background }}>
        <CanvasView key={colorProfile} session={session} />
        {!layout.isUiHidden && <PlaneLabels session={session} />}
        <SceneLink session={session} />
        {!layout.isUiHidden && <Toolbar session={session} />}
        <PictureUploads />
        <ImportCard fileId={session.fileId} />
      </main>
      <RightPanel session={session} controller={controller} />
      <SaveDialogs link={session.psd} onClose={session.focusCanvas} />
      {layout.dialog === 'actions' && <CommandPalette session={session} onClose={close} />}
      {layout.dialog === 'shortcuts' && <ShortcutsSheet session={session} onClose={close} />}
      {layout.dialog === 'preferences' && <PreferencesDialog session={session} onClose={close} />}
      {layout.dialog === 'memory' && <MemoryDialog session={session} onClose={close} />}
      {layout.dialog === 'export' && <ExportDialog session={session} onClose={close} />}
      {layout.dialog === 'share' && <ShareDialog fileId={session.fileId} onClose={close} />}
    </div>
  );
}

function useColorProfile({ controller: { store } }: EditorSession) {
  const [profile, setProfile] = useState(store.colorProfile);
  useEffect(
    () => store.onChange(({ key }) => key === 'colorProfile' && setProfile(store.colorProfile)),
    [store],
  );
  return profile;
}

/** The colour behind the layers, or undefined for the one of the theme. */
function usePageBackground({ controller }: EditorSession): string | undefined {
  useSignal(controller.revision);
  const page = controller.pageId ? controller.scene.getNode(controller.pageId) : undefined;
  const paint = page?.properties.fills[0];
  if (!paint?.color || !paint.visible) return undefined;
  const { r, g, b } = paint.color;
  const [red, green, blue] = [r, g, b].map((channel) => Math.round(channel * 255));
  return `rgb(${red} ${green} ${blue} / ${paint.opacity})`;
}
