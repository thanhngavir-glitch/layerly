import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { watchAccount } from './app/account.js';
import { errorMessage } from './app/api.js';
import { closeDialog, openDialog } from './app/dialogs.js';
import { nextPath } from './app/links.js';
import { navigate, usePath } from './app/router.js';
import { startSession } from './app/session.js';
import { useAppStore } from './app/store.js';
import { AdminPage } from './auth/AdminPage.js';
import { ChangePasswordDialog } from './auth/ChangePasswordDialog.js';
import { LoginPage } from './auth/LoginPage.js';
import { ResetPasswordPage } from './auth/ResetPasswordPage.js';
import { PluginsPage, ShortLinkPage } from './features/plane/index.js';
import { PsdPages, UploadHost } from './features/psd-library/index.js';
import { SyncHost } from './features/psd-sync/index.js';
import { FilesPage } from './files/FilesPage.js';
import './ui/theme.js';
import './styles/tokens.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/editor.css';
import './styles/app.css';
import { MenuHost } from './ui/Menu.js';
import { ToastHost } from './ui/Toast.js';
import { TooltipHost } from './ui/Tooltip.js';
import { useSignal } from './ui/use-signal.js';

const EditorPage = lazy(() => import('./editor/EditorPage.js'));
const BenchmarkPage = import.meta.env.DEV
  ? lazy(() => import('./dev/bench/BenchmarkPage.js'))
  : undefined;

const EDITOR = /^\/editor\/([^/]+)$/;
const PSD = /^\/psd(\/|$)/;
const SHORT = /^\/s\/([\w-]+)$/;

function Page() {
  const path = usePath();
  const user = useAppStore((state) => state.user);
  const isEntry =
    ![EDITOR, PSD, SHORT].some((page) => page.test(path)) &&
    !['/admin', '/plugins', '/files'].includes(path);
  useEffect(() => {
    if (path === '/reset-password') return;
    if (user && isEntry) navigate(nextPath(window.location) ?? '/files', { replace: true });
    // The login page keeps its query, which says where to go on to and why a sign-in was refused.
    if (!user && isEntry && path !== '/signup' && path !== '/login')
      navigate('/login', { replace: true });
  }, [path, user, isEntry]);

  if (path === '/reset-password') return <ResetPasswordPage />;
  if (!user) return <LoginPage key={path} mode={path === '/signup' ? 'signup' : 'login'} />;
  const fileId = EDITOR.exec(path)?.[1];
  if (fileId) return <EditorPage key={fileId} fileId={fileId} />;
  if (PSD.test(path)) return <PsdPages path={path} />;
  const code = SHORT.exec(path)?.[1];
  if (code) return <ShortLinkPage key={code} code={code} />;
  if (path === '/plugins') return <PluginsPage />;
  return path === '/admin' ? <AdminPage /> : <FilesPage />;
}

function App() {
  const [isReady, setReady] = useState(false);
  const [failure, setFailure] = useState<string>();
  const dialog = useSignal(openDialog);
  useEffect(() => {
    startSession()
      .catch((error) => setFailure(errorMessage(error)))
      .finally(() => setReady(true));
    return watchAccount();
  }, []);
  if (failure)
    return (
      <div className="notice" role="alert">
        <p>{failure}</p>
        <button className="btn btn--primary btn--md" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    );
  if (!isReady) return <div className="notice">Loading…</div>;
  return (
    <>
      <Suspense fallback={<div className="notice">Loading…</div>}>
        <Page />
      </Suspense>
      {dialog === 'change-password' && <ChangePasswordDialog onClose={closeDialog} />}
      <UploadHost />
      <SyncHost />
      <MenuHost />
      <TooltipHost />
      <ToastHost />
    </>
  );
}

const root = createRoot(document.getElementById('root')!);
if (BenchmarkPage && window.location.pathname === '/dev/bench')
  root.render(
    <Suspense>
      <BenchmarkPage />
    </Suspense>,
  );
else root.render(<App />);
