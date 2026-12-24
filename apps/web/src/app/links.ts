import { showToast } from '../ui/Toast.js';
import { useAppStore } from './store.js';

/** The address of a file, and of a comment thread in it. */
export function filePath(fileId: string, threadId?: string): string {
  return `/editor/${fileId}${threadId ? `?thread=${threadId}` : ''}`;
}

/** A link that also works for people who cannot reach the address this page is open at. */
export function linkTo(path: string): string {
  return `${useAppStore.getState().config.shareOrigin ?? window.location.origin}${path}`;
}

/** Where to go after signing in, if that is a file. Anything else could lead to another site. */
export function nextPath({ pathname, search }: { pathname: string; search: string }): string | undefined {
  const next = pathname.startsWith('/editor/')
    ? pathname + search
    : new URLSearchParams(search).get('next');
  return next && /^\/editor\/[\w-]+(\?thread=[\w-]+)?$/.test(next) ? next : undefined;
}

export function copyLink(path: string): void {
  navigator.clipboard.writeText(linkTo(path)).then(
    () => showToast('Link copied'),
    () => showToast('The link could not be copied'),
  );
}
