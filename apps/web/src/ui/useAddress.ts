import { useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * The page's settings in the address. `update` changes only the names it is
 * given and keeps every other one.
 *
 * It builds from the latest address, not the one this render saw. Two changes
 * in quick succession can both run before the page renders again, and starting
 * each from the render-time copy would drop the first. The function form of
 * setSearchParams also hands back the render-time value. Call this once per
 * page, so every change goes through the same copy.
 */
export function useAddress() {
  const [params, setParams] = useSearchParams();
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);

  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;

  const update = useCallback(
    (changes: Record<string, string | number | undefined>) => {
      const next = new URLSearchParams(latest.current);
      for (const [name, value] of Object.entries(changes)) {
        if (value === undefined || value === '') next.delete(name);
        else next.set(name, String(value));
      }
      latest.current = next;
      setParamsRef.current(next, { replace: true });
    },
    [],
  );
  return [params, update] as const;
}
