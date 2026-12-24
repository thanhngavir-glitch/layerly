import { api, send } from './api.js';
import { navigate } from './router.js';
import { useAppStore, type AppConfig, type User } from './store.js';

const LOGGED_OUT_KEY = 'ds-logged-out';
const ACCOUNT_PAGE = /^\/(login|signup|reset)/;

/**
 * In the demo, opening any page signs in one of the sample people and stays there. Who has logged
 * out stays logged out in this tab, until they open the start page.
 */
export function demoPerson(
  { demoAutoLogin }: AppConfig,
  { pathname, search }: { pathname: string; search: string },
  hasLoggedOut: boolean,
): string | undefined {
  if (!demoAutoLogin || ACCOUNT_PAGE.test(pathname)) return undefined;
  if (hasLoggedOut && pathname !== '/') return undefined;
  return new URLSearchParams(search).get('as') ?? '1';
}

export async function startSession(): Promise<void> {
  const { setConfig, setUser } = useAppStore.getState();
  const [config, me] = await Promise.all([
    api<AppConfig>('/api/config'),
    api<User | { user: null }>('/api/auth/me'),
  ]);
  setConfig(config);
  if ('id' in me) {
    sessionStorage.removeItem(LOGGED_OUT_KEY);
    return setUser(me);
  }
  const hasLoggedOut = sessionStorage.getItem(LOGGED_OUT_KEY) !== null;
  const person = demoPerson(config, window.location, hasLoggedOut);
  if (!person) return;
  const { user } = await api<{ user: User }>(
    `/api/auth/demo-login?as=${encodeURIComponent(person)}`,
  );
  sessionStorage.removeItem(LOGGED_OUT_KEY);
  setUser(user);
}

export async function logOut(): Promise<void> {
  await send('POST', '/api/auth/logout');
  sessionStorage.setItem(LOGGED_OUT_KEY, '1');
  navigate('/login');
  useAppStore.getState().setUser(null);
}

/** Signs in another sample person. Only works in the demo. */
export async function switchDemoPerson(person: number): Promise<void> {
  await send('POST', '/api/auth/logout');
  window.location.assign(`/?as=${person}`);
}
