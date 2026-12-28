import { useCallback, useEffect, useRef, useState } from 'react';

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

/**
 * Says whether a tap counts, for a choice that moves the page: the second half
 * of a double tap can land on another choice.
 */
export function useSingleTap(): () => boolean {
  const last = useRef(-Infinity);
  return useCallback(() => {
    const now = performance.now();
    if (now - last.current < DOUBLE_TAP_MS) return false;
    last.current = now;
    return true;
  }, []);
}
