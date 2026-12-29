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

/** Where somebody new makes an account, and goes on to a file. The code is needed if there is one. */
export function invitePath(code: string, next?: string): string {
  const query = new URLSearchParams({ ...(code && { code }), ...(next && { next }) });
  return query.size > 0 ? `/signup?${query}` : '/signup';
}

const FILE = /^\/(s\/[\w-]+|editor\/[\w-]+(\?(thread=[\w-]+|scene=[\w%-]+&link=[\w-]+))?|psd\/folder\/[\w-]+|psd\/[\w-]+(\?(thread=[\w-]+|comments))?|psd\/[\w-]+\/versions(\/[\w-]+)?(\?thread=[\w-]+)?)$/;

/**
 * Where to go after signing in, if that is a file, a folder or a short link. Anything else could
 * lead to another site.
 */
export function nextPath({ pathname, search }: { pathname: string; search: string }): string | undefined {
  const next = /^\/(editor|psd|s)\//.test(pathname)
    ? pathname + search
    : new URLSearchParams(search).get('next');
  return next && FILE.test(next) ? next : undefined;
}

export function copyLink(path: string, done = 'Link copied'): void {
  navigator.clipboard.writeText(linkTo(path)).then(
    () => showToast(done),
    () => showToast('The link could not be copied'),
  );
}
