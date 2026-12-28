import { useEffect, useState } from 'react';

const DOUBLE_TAP_MS = 500;

/**
 * False for the first moment of a view. The second half of a double tap lands
 * on whatever has just opened, and must not confirm it.
 */
export function useReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), DOUBLE_TAP_MS);
    return () => clearTimeout(timer);
  }, []);
  return ready;
}
