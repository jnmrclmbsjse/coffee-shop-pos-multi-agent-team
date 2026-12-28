import { act, useState, type ReactNode } from 'react';
import { NavigationType, Router, type Navigator, type To } from 'react-router-dom';

/**
 * For tests: a router that shows a new address only when the test says so. On a
 * busy device the real one can also show an address after the next change was
 * made, but a test cannot choose when.
 */
export function lateRouter(address: string) {
  type Shown = {
    type: NavigationType;
    location: { pathname: string; search: string; state: unknown; key: string };
  };
  const waiting: Shown[] = [];
  let show: (next: Shown) => void;

  function arrive(to: To, type: NavigationType, state: unknown = null): Shown {
    const { pathname, search } = new URL(
      typeof to === 'string' ? to : `${to.pathname ?? ''}${to.search ?? ''}`,
      'http://shop.test',
    );
    return { type, location: { pathname, search, state, key: crypto.randomUUID() } };
  }
  const navigator: Navigator = {
    createHref: (to) => String(to),
    go: () => undefined,
    push: (to, state) => waiting.push(arrive(to, NavigationType.Push, state)),
    replace: (to, state) => waiting.push(arrive(to, NavigationType.Replace, state)),
  };
  const first = arrive(address, NavigationType.Pop);

  function LateRouter({ children }: { children: ReactNode }) {
    const [shown, setShown] = useState(first);
    show = setShown;
    return (
      <Router
        location={shown.location}
        navigationType={shown.type}
        navigator={navigator}
      >
        {children}
      </Router>
    );
  }
  return {
    LateRouter,
    /** Shows the oldest address that still waits. */
    showNext() {
      const next = waiting.shift();
      if (!next) throw new Error('No address is waiting.');
      act(() => show(next));
    },
    /** An address from outside the page: a link, or Back and Forward. */
    showOutside(to: string, type: NavigationType, state?: unknown) {
      act(() => show(arrive(to, type, state)));
    },
    waiting: () => waiting.map(({ location }) => location.search),
  };
}
