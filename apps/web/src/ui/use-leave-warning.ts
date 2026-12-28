import { useEffect, useLayoutEffect } from 'react';

/** React Router keeps each entry's position in the history state. */
function historyIndex(): number | undefined {
  return (window.history.state as { idx?: number } | null)?.idx;
}

/** For a save that has no answer yet. */
export const SAVING_WARNING =
  'This is still being saved. If you leave now, you will not see whether it was saved. Leave anyway?';

export const DELETING_WARNING =
  'This is still being deleted. If you leave now, you will not see whether it was deleted. Leave anyway?';

interface Guard {
  message: string;
  /** Path and search: one page can hold several addresses, as the Journal does. */
  address: string;
  /** Another address of the same page does not lose anything. */
  isOtherTabSafe: boolean;
  index: number | undefined;
}

const addressOf = ({ pathname, search }: Pick<Location, 'pathname' | 'search'>) =>
  pathname + search;

function staysAt(guard: Guard, next: Pick<Location, 'pathname' | 'search'>) {
  return (
    addressOf(next) === guard.address ||
    (guard.isOtherTabSafe && next.pathname === guard.address.split('?')[0])
  );
}

/** Newest last: a window over the page asks in place of the page. */
const guards: Guard[] = [];
let returning = false;

// Added when this file loads, so it runs before the router's own listener.
// Chrome calls these in the order they were added, capture or not.
window.addEventListener('popstate', (event) => {
  if (returning) {
    returning = false;
    event.stopImmediatePropagation();
    return;
  }
  const guard = guards.at(-1);
  if (!guard || staysAt(guard, window.location) || confirmLeave()) return;
  event.stopImmediatePropagation();
  returning = true;
  // The address has already moved, so step back to the page.
  window.history.go((guard.index ?? 1) - (historyIndex() ?? 0));
});

/**
 * For a button that leaves the page, such as Sign out. It asks once: `first`,
 * or else the page's own question.
 */
export function confirmLeave(first: string | null = null): boolean {
  const question = first ?? guards.at(-1)?.message ?? null;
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
 * or Back and Forward. A page and a window over it can both use it.
 *
 * React Router's own `useBlocker` needs a data router, and the app uses
 * `BrowserRouter`. So this stops the click or the history step before the
 * router sees it.
 */
export function useLeaveWarning(
  active: boolean,
  message: string,
  { isOtherTabSafe = false } = {},
) {
  useUnloadWarning(active);
  // A layout effect, so no tap can come between the drawing and the clean-up.
  useLayoutEffect(() => {
    if (!active) return;
    const guard = {
      message,
      address: addressOf(window.location),
      isOtherTabSafe,
      index: historyIndex(),
    };
    guards.push(guard);

    function onClick(event: MouseEvent) {
      if (
        guards.at(-1) !== guard ||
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
        // The menu link to this page drops the tab or ledger in the address.
        (link.pathname === window.location.pathname &&
          (isOtherTabSafe || link.search === window.location.search))
      )
        return;
      if (confirmLeave()) return;
      event.preventDefault();
      event.stopPropagation();
    }

    document.addEventListener('click', onClick, true);
    return () => {
      guards.splice(guards.indexOf(guard), 1);
      document.removeEventListener('click', onClick, true);
    };
  }, [active, isOtherTabSafe, message]);
}
