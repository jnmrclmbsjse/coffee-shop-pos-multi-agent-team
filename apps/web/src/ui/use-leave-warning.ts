import { useEffect } from 'react';

/** React Router keeps each entry's position in the history state. */
function historyIndex(): number | undefined {
  return (window.history.state as { idx?: number } | null)?.idx;
}

/**
 * Asks before unsaved work is lost: closing the tab, a link to another page,
 * or Back and Forward.
 *
 * React Router's own `useBlocker` needs a data router, and the app uses
 * `BrowserRouter`. So this stops the click or the history step before the
 * router sees it.
 */
export function useLeaveWarning(active: boolean, message: string) {
  useEffect(() => {
    if (!active) return;
    const page = window.location.pathname;
    const index = historyIndex();
    let returning = false;

    function onUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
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
      if (window.confirm(message)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    function onHistoryStep(event: PopStateEvent) {
      if (returning) {
        returning = false;
        event.stopImmediatePropagation();
        return;
      }
      if (window.location.pathname === page || window.confirm(message)) return;
      event.stopImmediatePropagation();
      returning = true;
      // The address has already moved, so step back to this page.
      window.history.go((index ?? 1) - (historyIndex() ?? 0));
    }

    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onHistoryStep, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onHistoryStep, true);
    };
  }, [active, message]);
}
