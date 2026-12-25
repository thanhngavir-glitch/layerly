import { lazy, useEffect } from 'react';
import { useMay } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { FolderPage } from './FolderPage.js';
import { FoldersPage } from './FoldersPage.js';
import { LIBRARY_PATH, REVIEWS_PATH } from './library.js';
import './library.css';

const ViewerPage = lazy(() => import('../psd-viewer/ViewerPage.js'));

const ReviewPage = lazy(() => import('../psd-review/ReviewPage.js'));
const ReviewsPage = lazy(() => import('../psd-review/ReviewsPage.js'));

const FOLDER = /^\/psd\/folder\/([^/]+)$/;
const FILE = /^\/psd\/([^/]+)$/;
const VERSIONS = /^\/psd\/([^/]+)\/versions(?:\/([^/]+))?$/;

/** Everything below `/psd`. */
export function PsdPages({ path }: { path: string }) {
  const folderId = FOLDER.exec(path)?.[1];
  const fileId = FILE.exec(path)?.[1];
  const [, reviewedId, versionId] = VERSIONS.exec(path) ?? [];
  const mayReview = useMay('review');
  const isUnknown =
    path === REVIEWS_PATH
      ? !mayReview
      : !folderId && !fileId && !reviewedId && path !== LIBRARY_PATH;
  useEffect(() => {
    if (isUnknown) navigate(LIBRARY_PATH, { replace: true });
  }, [isUnknown]);
  if (isUnknown) return null;
  if (path === REVIEWS_PATH) return <ReviewsPage />;
  if (reviewedId) return <ReviewPage key={reviewedId} psdId={reviewedId} versionId={versionId} />;
  if (folderId) return <FolderPage key={folderId} folderId={folderId} />;
  if (fileId) return <ViewerPage key={fileId} fileId={fileId} />;
  return <FoldersPage />;
}
