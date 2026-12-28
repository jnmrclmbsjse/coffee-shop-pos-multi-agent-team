import { useEffect } from 'react';

const RECHECK_AFTER_MS = 60_000;

/**
 * Runs `check` when the page opens, and again when the owner comes back to it
 * after a minute or more. `check` must stay the same function between renders.
 */
export function useCheckOnReturn(check: () => void) {
  useEffect(() => {
    let checkedAt = 0;
    const checkNow = () => {
      checkedAt = Date.now();
      check();
    };
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - checkedAt >= RECHECK_AFTER_MS
      ) {
        checkNow();
      }
    };
    checkNow();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [check]);
}
