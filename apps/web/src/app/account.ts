import { api } from './api.js';
import { useAppStore, type User } from './store.js';

let round = 0;

/** Asks what the signed-in person may do now. An admin can change that at any time. */
export async function refreshAccount(): Promise<void> {
  const mine = (round += 1);
  const answer = await api<User | { user: null }>('/api/auth/me').catch(() => undefined);
  // An answer to an earlier question may be about the time before the last change.
  if (!answer || mine !== round) return;
  const { user, setUser } = useAppStore.getState();
  const next = 'id' in answer ? answer : null;
  // Another tab may have signed in somebody else. That is for the next page to find out.
  if (!user || (next && next.id !== user.id)) return;
  if (JSON.stringify(next) !== JSON.stringify(user)) setUser(next);
}

/** Asks again whenever the person comes back to the window. Returns how to stop that. */
export function watchAccount(): () => void {
  const refresh = () => {
    if (document.visibilityState === 'visible' && useAppStore.getState().user) void refreshAccount();
  };
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
