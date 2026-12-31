import { useEffect, useMemo, useRef } from 'react';
import { concerns, watchLibrary } from '../psd-library/live-updates.js';
import { PlaneLinks } from './plane-links.js';

const REFRESH_MS = 2 * 60_000;

/** The tasks of a PSD. How far they are is asked again while somebody looks at the page. */
export function usePsdLinks(psdId: string, folderId?: string): PlaneLinks {
  const links = useMemo(() => new PlaneLinks({ psdId }), [psdId]);
  const folder = useRef(folderId);
  folder.current = folderId;
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void links.refresh();
    };
    refresh();
    const unwatch = watchLibrary((news) => {
      const isMeant = concerns(news, folder.current ? [folder.current] : []);
      if (isMeant && (!news.about || news.about === 'tasks')) void links.load();
    });
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => {
      unwatch();
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [links]);
  return links;
}
