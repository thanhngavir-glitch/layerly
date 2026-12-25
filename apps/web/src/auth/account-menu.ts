import { showDialog } from '../app/dialogs.js';
import { leavePage } from '../app/page-hold.js';
import { navigate } from '../app/router.js';
import { logOut, switchDemoPerson } from '../app/session.js';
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
  const people: MenuItem[] = [1, 2, 3].map((person) => ({
    label: `Sample person ${person}`,
    run: () => leavePage(() => void switchDemoPerson(person)),
  }));
  return [
    { heading: `${user.name} · ${user.email}` },
    { label: 'Theme', items: themeItems() },
    { label: 'Change password…', run: () => showDialog('change-password') },
    ...(user.isAdmin ? [{ label: 'Manage accounts', run: () => navigate('/admin') }] : []),
    ...(config.demoAutoLogin ? [{ label: 'Switch person', items: people }] : []),
    'separator',
    { label: 'Log out', run: () => leavePage(() => void logOut()) },
  ];
}
