import { useEffect } from 'react';

/** React Router keeps each entry's position in the history state. */
function historyIndex(): number | undefined {
  return (window.history.state as { idx?: number } | null)?.idx;
}

interface Guard {
  message: string;
  page: string;
  index: number | undefined;
}

let guard: Guard | null = null;
let returning = false;

// Added when this file loads, so it runs before the router's own listener.
// Chrome calls these in the order they were added, capture or not.
window.addEventListener('popstate', (event) => {
  if (returning) {
    returning = false;
    event.stopImmediatePropagation();
    return;
  }
  if (!guard || window.location.pathname === guard.page || confirmLeave())
    return;
  event.stopImmediatePropagation();
  returning = true;
  // The address has already moved, so step back to the page.
  window.history.go((guard.index ?? 1) - (historyIndex() ?? 0));
});

/**
 * For a button that leaves the page, such as Sign out. It asks once: the page's
 * own question, or else `otherwise`.
 */
export function confirmLeave(otherwise: string | null = null): boolean {
  const question = guard?.message ?? otherwise;
  return question === null || window.confirm(question);
}

/** Asks before the tab is closed or reloaded, and not before another page. */
export function useUnloadWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    function onUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [active]);
}

/**
 * Asks before unsaved work is lost: closing the tab, a link to another page,
 * or Back and Forward. One page at a time can use it.
 *
 * React Router's own `useBlocker` needs a data router, and the app uses
 * `BrowserRouter`. So this stops the click or the history step before the
 * router sees it.
 */
export function useLeaveWarning(active: boolean, message: string) {
  useUnloadWarning(active);
  useEffect(() => {
    if (!active) return;
    const page = window.location.pathname;
    guard = { message, page, index: historyIndex() };

    function onClick(event: MouseEvent) {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest<HTMLAnchorElement>('a[href]');
      if (
        !link ||
        (link.target && link.target !== '_self') ||
        link.origin !== window.location.origin ||
        link.pathname === page
      )
        return;
      if (confirmLeave()) return;
      event.preventDefault();
      event.stopPropagation();
    }

    document.addEventListener('click', onClick, true);
    return () => {
      guard = null;
      document.removeEventListener('click', onClick, true);
    };
  }, [active, message]);
}
