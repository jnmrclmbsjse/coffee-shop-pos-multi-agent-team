import { useSyncExternalStore } from 'react';

export type ThemeName = 'light' | 'dark' | 'automatic';

export const THEME_KEY = 'ucm.theme.v1';
const DEVICE_IS_DARK = '(prefers-color-scheme: dark)';

/** Used only when the browser refuses to store. Gone when the page closes. */
let notStored: ThemeName | null = null;

function rememberedTheme(): ThemeName {
  if (notStored !== null) return notStored;
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return stored === 'dark' || stored === 'automatic' ? stored : 'light';
  } catch {
    return 'light';
  }
}

/** The same steps as public/theme.js, which runs before the first paint. */
function applyTheme() {
  const choice = rememberedTheme();
  const isDark =
    choice === 'dark' ||
    (choice === 'automatic' && window.matchMedia(DEVICE_IS_DARK).matches);
  const theme = isDark ? 'dark' : 'light';
  const page = document.documentElement;
  page.dataset.theme = theme;
  page.style.colorScheme = theme;
  const bar = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  const colour = bar?.dataset[theme];
  if (bar && colour) bar.content = colour;
}

const listeners = new Set<() => void>();

function changed() {
  applyTheme();
  listeners.forEach((listener) => listener());
}

/** Follow the stored choice, other tabs and the device until the page closes. */
export function startTheme(): () => void {
  const device = window.matchMedia(DEVICE_IS_DARK);
  applyTheme();
  window.addEventListener('storage', changed);
  // A page that Back restores was frozen, so it missed every change.
  window.addEventListener('pageshow', changed);
  device.addEventListener('change', applyTheme);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener('pageshow', changed);
    device.removeEventListener('change', applyTheme);
  };
}

export function chooseTheme(theme: ThemeName) {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
    notStored = null;
  } catch {
    notStored = theme;
  }
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useThemeChoice(): [ThemeName, (theme: ThemeName) => void] {
  return [useSyncExternalStore(subscribe, rememberedTheme), chooseTheme];
}
