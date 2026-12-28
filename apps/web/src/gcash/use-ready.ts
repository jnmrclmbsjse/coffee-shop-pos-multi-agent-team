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

/** Where a finger or the mouse came down. A key has no place. */
export type TapPlace = { x: number; y: number } | null;

/** Two taps of one finger are never exactly on the same point. */
const SAME_PLACE_PX = 40;

/**
 * Says whether a choice counts, when a choice moves the page: the second half
 * of a double tap is on the same place of the screen, but on another choice.
 */
export function useSingleTap(): (place: TapPlace) => boolean {
  const last = useRef<{ x: number; y: number; at: number } | null>(null);
  return useCallback((place) => {
    if (!place) return true;
    const at = performance.now();
    const before = last.current;
    if (
      before &&
      at - before.at < DOUBLE_TAP_MS &&
      Math.hypot(place.x - before.x, place.y - before.y) < SAME_PLACE_PX
    ) {
      return false;
    }
    last.current = { ...place, at };
    return true;
  }, []);
}
