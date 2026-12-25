import { showDialog } from '../app/dialogs.js';
import { leavePage } from '../app/page-hold.js';
import { navigate } from '../app/router.js';
import { logOut, switchDemoPerson } from '../app/session.js';
import { roleLabel, ROLES } from '../app/roles.js';
import { useAppStore } from '../app/store.js';
import type { MenuItem } from '../ui/Menu.js';
import { setTheme, themeChoice, type ThemeChoice } from '../ui/theme.js';

export function themeItems(): MenuItem[] {
  const choices: [ThemeChoice, string][] = [
    ['dark', 'Dark'],
    ['light', 'Light'],
    ['system', 'Use system setting'],
  ];
  return choices.map(([choice, label]) => ({
    label,
    checked: themeChoice.value === choice,
    run: () => setTheme(choice),
  }));
}

export function accountItems(): MenuItem[] {
  const { user, config } = useAppStore.getState();
  if (!user) return [];
  // The demo has one person for each role, in this order.
  const people: MenuItem[] = ROLES.map(({ label }, index) => ({
    label: `Sample person ${index + 1} · ${label}`,
    run: () => leavePage(() => void switchDemoPerson(index + 1)),
  }));
  return [
    { heading: `${user.name} · ${roleLabel(user.role)} · ${user.email}` },
    { label: 'Theme', items: themeItems() },
    { label: 'Change password…', run: () => showDialog('change-password') },
    ...(user.capabilities.manageAccounts ? [{ label: 'Manage accounts', run: () => navigate('/admin') }] : []),
    ...(config.demoAutoLogin ? [{ label: 'Switch person', items: people }] : []),
    'separator',
    { label: 'Log out', run: () => leavePage(() => void logOut()) },
  ];
}
