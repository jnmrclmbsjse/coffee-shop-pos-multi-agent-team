import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

interface Place {
  scroll: number;
  /** Where the table began on the screen. A notice above it can come or go. */
  tableTop?: number;
  /** The link that was pressed, which gets the focus back. */
  link?: string;
}

interface FromList {
  /** The router's key for the visit to the list. */
  listVisit?: string;
}

/** Where the person was, for each visit to a list. A reload empties it. */
const places = new Map<string, Place>();

const tableTop = () =>
  document.querySelector('main table')?.getBoundingClientRect().top;

/**
 * Brings the person back to their place in a list, once it is `ready`: after
 * Back or Forward, and after a page that used `useWayBack`. Any other link
 * opens the list at the top. A person who already scrolls, taps or types is
 * left alone.
 *
 * Give the result as `state` to each link that opens a row.
 */
export function useListPlace(ready: boolean): FromList {
  const location = useLocation();
  const isBackOrForward = useNavigationType() === 'POP';
  const visit = useRef(location.key);
  const waiting = useRef<Place | null>(null);

  useLayoutEffect(() => {
    visit.current = location.key;
    // A change by `useAddress` is the same visit under a new key.
    if (!isBackOrForward && location.state?.addressChange !== undefined) return;
    const from = isBackOrForward
      ? location.key
      : (location.state as FromList | null)?.listVisit;
    waiting.current = (from && places.get(from)) || null;
    // Also for a place that waits: it can be the top itself.
    if (!isBackOrForward && window.scrollY > 0) window.scrollTo(0, 0);
  }, [location]);

  useEffect(() => {
    function remember(link?: string) {
      // The browser can be at the next address while this page is still drawn.
      const shown = (window.history.state as { key?: string } | null)?.key;
      if (waiting.current || (shown ?? 'default') !== visit.current) return;
      places.set(visit.current, {
        scroll: window.scrollY,
        tableTop: tableTop(),
        link,
      });
    }
    const onScroll = () => remember();
    const onClick = (event: MouseEvent) =>
      remember(
        (event.target as Element).closest('a')?.getAttribute('href') ??
          undefined,
      );
    const stopWaiting = () => {
      waiting.current = null;
    };
    const onWheel = (event: WheelEvent) => {
      // A sideways swipe is how a trackpad goes Back.
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) stopWaiting();
    };
    const actions = ['pointerdown', 'touchmove', 'keydown'] as const;
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    document.addEventListener('click', onClick, true);
    for (const action of actions) {
      window.addEventListener(action, stopWaiting, { passive: true });
    }
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onWheel);
      document.removeEventListener('click', onClick, true);
      for (const action of actions) {
        window.removeEventListener(action, stopWaiting);
      }
    };
  }, []);

  useEffect(() => {
    if (!ready || !waiting.current) return;
    // The table can still change its height for the width it got.
    const frame = requestAnimationFrame(() => {
      const place = waiting.current;
      if (!place) return;
      waiting.current = null;
      if (place.scroll > 0) {
        const top = tableTop();
        window.scrollTo(
          0,
          top === undefined || place.tableTop === undefined
            ? place.scroll
            : window.scrollY + top - place.tableTop,
        );
      }
      if (!place.link || document.activeElement !== document.body) return;
      [...document.querySelectorAll<HTMLAnchorElement>('main a')]
        .find((link) => link.getAttribute('href') === place.link)
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [location, ready]);

  return { listVisit: location.key };
}

export interface WayBack {
  to: string;
  state: FromList;
}

/**
 * For a page that a list opens: the way back to the list as it was. The page's
 * own address carries the list's search. Opened from elsewhere, it leads to the
 * top of the list.
 */
export function useWayBack(list: string): WayBack {
  const { search, state } = useLocation();
  return {
    to: `${list}${search}`,
    state: { listVisit: (state as FromList | null)?.listVisit },
  };
}
