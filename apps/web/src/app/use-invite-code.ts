import { useEffect, useState } from 'react';
import { api, ApiError, errorMessage } from './api.js';
import { useAppStore } from './store.js';

/** `code` is empty when none is needed. `isAdminOnly` means that somebody else has to be asked. */
export type Invite = { code?: string; isAdminOnly?: boolean; failure?: string };

/**
 * What lets somebody new in. It is asked for before a button needs it, because Safari only lets a
 * page copy something right after the click.
 */
export function useInviteCode(isNeeded: boolean): Invite {
  const isAdmin = useAppStore(({ user }) => user?.isAdmin === true);
  const [invite, setInvite] = useState<Invite>({});
  useEffect(() => {
    if (!isNeeded || !isAdmin) return undefined;
    let isActive = true;
    const show = (next: Invite) => isActive && setInvite(next);
    api<{ code: string }>('/api/admin/invite').then(show, (error: unknown) =>
      show(
        error instanceof ApiError && error.status === 403
          ? { isAdminOnly: true }
          : { failure: errorMessage(error) },
      ),
    );
    return () => {
      isActive = false;
    };
  }, [isNeeded, isAdmin]);
  return isAdmin ? invite : { isAdminOnly: true };
}
