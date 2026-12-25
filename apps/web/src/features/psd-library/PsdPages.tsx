import { lazy, useEffect } from 'react';
import { navigate } from '../../app/router.js';
import { FolderPage } from './FolderPage.js';
import { FoldersPage } from './FoldersPage.js';
import { LIBRARY_PATH } from './library.js';
import './library.css';

const ViewerPage = lazy(() => import('../psd-viewer/ViewerPage.js'));

const FOLDER = /^\/psd\/folder\/([^/]+)$/;
const FILE = /^\/psd\/([^/]+)$/;

/** Everything below `/psd`. */
export function PsdPages({ path }: { path: string }) {
  const folderId = FOLDER.exec(path)?.[1];
  const fileId = FILE.exec(path)?.[1];
  const isUnknown = !folderId && !fileId && path !== LIBRARY_PATH;
  useEffect(() => {
    if (isUnknown) navigate(LIBRARY_PATH, { replace: true });
  }, [isUnknown]);
  if (folderId) return <FolderPage key={folderId} folderId={folderId} />;
  if (fileId) return <ViewerPage key={fileId} fileId={fileId} />;
  return <FoldersPage />;
}
