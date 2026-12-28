import { useCallback, useLayoutEffect, useRef } from 'react';
import {
  useLocation,
  useNavigationType,
  useSearchParams,
} from 'react-router-dom';

/** Counts the changes of every page, so a number is never used twice. */
let lastChange = 0;

/**
 * The page's settings in the address. `update` changes only the names it is
 * given and keeps every other one.
 *
 * It builds from the latest address, not the one this render saw. Two changes
 * in quick succession can both run before the page renders again, and starting
 * each from the render-time copy would drop the first. The function form of
 * setSearchParams also hands back the render-time value. Call this once per
 * page, so every change goes through the same copy.
 *
 * The router can show an address after a newer change was made. Each change
 * therefore carries a number, and an older one of our own does not replace the
 * latest copy. Any other address does: a link, Back or Forward.
 *
 * A page that was left changes nothing, or it would pull the person back. That
 * is also true while the next page is still being drawn.
 */
export function useAddress() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const isBackOrForward = useNavigationType() === 'POP';
  const latest = useRef(params);
  // A layout effect, so no change can come between the drawing and this copy.
  useLayoutEffect(() => {
    // Back can return to an entry that still has its old number.
    const change = isBackOrForward ? undefined : location.state?.addressChange;
    if (change === undefined || change === lastChange) latest.current = params;
    // `location` is new for every address shown, also when the text is the same.
  }, [location]);

  /** The browser's own path while this page is open. Null once it is gone. */
  const openPath = useRef<string | null>(null);
  useLayoutEffect(() => {
    openPath.current = window.location.pathname;
    return () => {
      openPath.current = null;
    };
  }, [location.pathname]);

  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;

  const update = useCallback(
    (changes: Record<string, string | number | undefined>) => {
      if (window.location.pathname !== openPath.current) return;
      const next = new URLSearchParams(latest.current);
      for (const [name, value] of Object.entries(changes)) {
        if (value === undefined || value === '') next.delete(name);
        else next.set(name, String(value));
      }
      latest.current = next;
      lastChange += 1;
      setParamsRef.current(next, {
        replace: true,
        state: { addressChange: lastChange },
      });
    },
    [],
  );
  return [params, update] as const;
}
