import { useCallback, useSyncExternalStore } from 'react';

/** Also in the stylesheets, which cannot read it from here. */
export const PHONE = '(max-width: 760px)';

/** False where the browser cannot tell, as in a unit test. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener?.('change', onChange);
      return () => list?.removeEventListener?.('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(query).matches ?? false,
  );
}
