import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import firstPaintScript from '../../public/theme.js?raw';
import { startTheme, THEME_KEY } from './theme';
import { AppearanceButton, ThemeChoice } from './ThemeChoice';

let deviceIsDark = false;
let deviceListeners = new Set<() => void>();
let stop: () => void = () => {};

const page = document.documentElement;
const shown = () => page.dataset.theme;
const barColour = () =>
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content;

function setDevice(isDark: boolean) {
  deviceIsDark = isDark;
  act(() => deviceListeners.forEach((listener) => listener()));
}

function blockStorage() {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
}

const start = () => {
  stop = startTheme();
};
const beforeFirstPaint = () => new Function(firstPaintScript)();

beforeEach(() => {
  deviceIsDark = false;
  deviceListeners = new Set();
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return deviceIsDark;
    },
    addEventListener: (_: string, listener: () => void) =>
      deviceListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      deviceListeners.delete(listener),
  }));
  document.head.innerHTML =
    '<meta name="theme-color" content="none" data-light="#ffffff" data-dark="#000000">';
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  page.removeAttribute('data-theme');
  page.removeAttribute('style');
});

const cases = [
  ['nothing', null, false, 'light'],
  ['nothing, on a dark device', null, true, 'light'],
  ['light, on a dark device', 'light', true, 'light'],
  ['dark', 'dark', false, 'dark'],
  ['automatic, on a light device', 'automatic', false, 'light'],
  ['automatic, on a dark device', 'automatic', true, 'dark'],
  ['an unknown value', '{"mode":"dark"}', true, 'light'],
] as const;

describe.each([
  ['theme.js, before the first paint', beforeFirstPaint],
  ['the app', start],
])('%s', (_, run) => {
  it.each(cases)(
    'Theme_WithStored %s_IsRight',
    (_name, stored, isDark, expected) => {
      if (stored !== null) window.localStorage.setItem(THEME_KEY, stored);
      deviceIsDark = isDark;

      run();

      expect(shown()).toBe(expected);
      expect(page.style.colorScheme).toBe(expected);
      expect(barColour()).toBe(expected === 'dark' ? '#000000' : '#ffffff');
    },
  );

  it('Theme_WhenStorageIsBlocked_IsLight', () => {
    blockStorage();
    deviceIsDark = true;

    expect(run).not.toThrow();

    expect(shown()).toBe('light');
  });
});

describe('theme choice', () => {
  it('Choice_WhenMade_ShowsAtOnceAndIsRemembered', () => {
    start();
    render(<ThemeChoice />);
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));

    expect(shown()).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  it('Choice_WhenStorageIsBlocked_StillWorksOnThisPage', () => {
    blockStorage();
    start();
    render(<ThemeChoice />);

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));

    expect(shown()).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();

    // The module remembers it, so put it back for the next test.
    vi.restoreAllMocks();
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
  });

  it('Automatic_WhenTheDeviceChanges_Follows', () => {
    window.localStorage.setItem(THEME_KEY, 'automatic');
    start();
    expect(shown()).toBe('light');

    setDevice(true);
    expect(shown()).toBe('dark');

    setDevice(false);
    expect(shown()).toBe('light');
  });

  it('LightChoice_WhenTheDeviceTurnsDark_StaysLight', () => {
    window.localStorage.setItem(THEME_KEY, 'light');
    start();

    setDevice(true);

    expect(shown()).toBe('light');
  });

  it('OtherTab_WhenItChooses_ThisPageFollows', () => {
    start();
    render(<ThemeChoice />);

    window.localStorage.setItem(THEME_KEY, 'dark');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY }));
    });

    expect(shown()).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
  });

  it('Page_WhenBackRestoresIt_ShowsTheNewChoice', () => {
    start();
    render(<ThemeChoice />);

    window.localStorage.setItem(THEME_KEY, 'dark');
    act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });

    expect(shown()).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
  });

  it('AppearanceButton_WhenPressed_OpensTheChoice', () => {
    render(<AppearanceButton />);

    fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));

    expect(screen.getByRole('dialog', { name: 'Appearance' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Automatic' })).toBeEnabled();
  });
});

describe('index.html', () => {
  it('ThemeScript_InThePage_BlocksTheFirstPaint', () => {
    const html = new DOMParser().parseFromString(indexHtml, 'text/html');
    const script = html.head.querySelector('script[src="/theme.js"]');
    const bar = html.head.querySelector('meta[name="theme-color"]');

    // async, defer and type="module" would all let the page paint first.
    expect(script?.getAttributeNames()).toEqual(['src']);
    expect(bar?.compareDocumentPosition(script!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});
