import { useEffect, useRef } from 'react';

const FIRST_DELAY_MS = 1000;
const LONGEST_DELAY_MS = 30_000;

type Listener = (folderId: string | undefined) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let wasConnected = false;

function tell(folderId: string | undefined): void {
  for (const listener of [...listeners]) listener(folderId);
}

function connect(): void {
  const { protocol, host } = window.location;
  const current = new WebSocket(
    `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/api/psds/events`,
  );
  socket = current;
  current.onmessage = ({ data }) => {
    const news = JSON.parse(String(data)) as { ready?: true; projectId?: string };
    if (!news.ready) return tell(news.projectId);
    failures = 0;
    // Things may have happened while nobody was listening.
    if (wasConnected) tell(undefined);
    wasConnected = true;
  };
  current.onclose = ({ code }) => {
    if (socket !== current) return;
    socket = undefined;
    // The server refuses people who are not signed in. The next page asks again.
    if (code === 1008 || listeners.size === 0) return;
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

/** Calls `listener` with the folder that changed, or with nothing when any could have. */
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

/** Runs `reload` now, whenever `key` changes, and whenever the folder changed on the server. */
export function useLiveReload(reload: () => void, key: string, folderId?: string): void {
  const latest = useRef({ reload, folderId });
  latest.current = { reload, folderId };
  useEffect(() => {
    latest.current.reload();
    return watchLibrary((changed) => {
      const { reload: run, folderId: mine } = latest.current;
      if (!changed || !mine || changed === mine) run();
    });
  }, [key]);
}
