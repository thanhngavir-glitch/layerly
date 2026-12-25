import { useSyncExternalStore } from 'react';
import { leavePage } from './page-hold.js';

const CHANGE = 'app:navigate';

export function navigate(path: string, { replace = false } = {}): void {
  if (path === window.location.pathname + window.location.search) return;
  const go = () => {
    window.history[replace ? 'replaceState' : 'pushState']({}, '', path);
    window.dispatchEvent(new Event(CHANGE));
  };
  // What comes after the path only says what to look at on the same page.
  if (path.split('?')[0] === window.location.pathname) go();
  else leavePage(go);
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(CHANGE, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(CHANGE, listener);
  };
}

export function useSearch(): URLSearchParams {
  return new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search));
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}
