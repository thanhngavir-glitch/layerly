import { useEffect, useRef } from 'react';
import { refreshAccount } from '../../app/account.js';
import { useMay } from '../../app/roles.js';

const FIRST_DELAY_MS = 1000;
const LONGEST_DELAY_MS = 30_000;

/** Without a folder, anything could have changed. */
export type LibraryNews = {
  projectId?: string;
  /** Only what people wrote about the files or laid on them, not the files themselves. */
  about?: 'comments' | 'effects';
};
type Listener = (news: LibraryNews) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let wasConnected = false;

function tell(news: LibraryNews): void {
  for (const listener of [...listeners]) listener(news);
}
/** What the person may do is known before the pages ask for everything again. */
const tellAll = () => void refreshAccount().then(() => tell({}));

function connect(): void {
  const { protocol, host } = window.location;
  const current = new WebSocket(
    `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/api/psds/events`,
  );
  socket = current;
  current.onmessage = ({ data }) => {
    const { ready, account, projectId, comments, effects } = JSON.parse(String(data)) as {
      ready?: true;
      /** The role of the person has changed. */
      account?: true;
      projectId?: string;
      comments?: true;
      effects?: true;
    };
    if (account) return tellAll();
    if (!ready)
      return tell({ projectId, about: comments ? 'comments' : effects ? 'effects' : undefined });
    failures = 0;
    // Things may have happened while nobody was listening.
    if (wasConnected) tellAll();
    wasConnected = true;
  };
  current.onclose = ({ code }) => {
    if (socket !== current) return;
    socket = undefined;
    // The server refuses people who are not signed in. The next page asks again.
    if (code === 1008) return void refreshAccount();
    if (listeners.size === 0) return;
    timer = setTimeout(connect, Math.min(LONGEST_DELAY_MS, FIRST_DELAY_MS * 2 ** failures));
    failures += 1;
  };
}

function disconnect(): void {
  clearTimeout(timer);
  const open = socket;
  socket = undefined;
  wasConnected = false;
  failures = 0;
  open?.close();
}

/** Calls `listener` whenever something in the library changed. */
export function watchLibrary(listener: Listener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    clearTimeout(timer);
    connect();
  }
  return () => {
    listeners.delete(listener);
    // Going from one page to another keeps the connection.
    setTimeout(() => listeners.size === 0 && disconnect());
  };
}

/**
 * Runs `reload` now, whenever `key` or what the person may do changes, and whenever the folder
 * changed on the server.
 */
export function useLiveReload(reload: () => void, key: string, folderId?: string): void {
  const latest = useRef({ reload, folderId });
  latest.current = { reload, folderId };
  const mayWrite = useMay('writeLibrary');
  useEffect(() => {
    latest.current.reload();
    return watchLibrary(({ projectId: changed }) => {
      const { reload: run, folderId: mine } = latest.current;
      if (!changed || !mine || changed === mine) run();
    });
  }, [key, mayWrite]);
}
