import { Signal } from '@design-studio/editor-engine';

export type ThemeChoice = 'dark' | 'light' | 'system';
export type Theme = 'dark' | 'light';

const KEY = 'ds-theme';
const systemLight = window.matchMedia('(prefers-color-scheme: light)');

function storedChoice(): ThemeChoice {
  const stored = localStorage.getItem(KEY);
  return stored === 'light' || stored === 'system' ? stored : 'dark';
}

function resolve(choice: ThemeChoice): Theme {
  if (choice === 'system') return systemLight.matches ? 'light' : 'dark';
  return choice;
}

export const themeChoice = new Signal<ThemeChoice>(storedChoice());
/** The theme that is shown. */
export const theme = new Signal<Theme>(resolve(themeChoice.value));

function apply(): void {
  const next = resolve(themeChoice.value);
  document.documentElement.dataset.theme = next;
  theme.publish(next);
}

export function setTheme(choice: ThemeChoice): void {
  localStorage.setItem(KEY, choice);
  themeChoice.publish(choice);
  apply();
}

export function toggleTheme(): void {
  setTheme(theme.value === 'dark' ? 'light' : 'dark');
}

systemLight.addEventListener('change', apply);
window.addEventListener('storage', (event) => {
  if (event.key !== KEY) return;
  themeChoice.publish(storedChoice());
  apply();
});
apply();
