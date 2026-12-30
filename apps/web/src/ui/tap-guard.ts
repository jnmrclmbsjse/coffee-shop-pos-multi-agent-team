import { useCallback, useEffect, useMemo, useRef } from 'react';

/** For a control that comes under the finger: longer than a double tap takes. */
export const TAP_GUARD_MS = 700;

/** A click comes this soon after the finger or the key goes up. */
const CLICK_FOLLOWS_MS = 500;

/** The press that goes on now, or the last one. A held key stays one press. */
let press: { startedAt: number; endedAt: number | null } | null = null;

const begin = (event: Event) => {
  press = { startedAt: event.timeStamp, endedAt: null };
};
const end = (event: Event) => {
  if (press) press.endedAt = event.timeStamp;
};
document.addEventListener('pointerdown', begin, true);
document.addEventListener('pointerup', end, true);
document.addEventListener('pointercancel', end, true);
document.addEventListener(
  'keydown',
  (event) => {
    if (!event.repeat) begin(event);
  },
  true,
);
document.addEventListener('keyup', end, true);
window.addEventListener('blur', () => (press = null));

/** A screen reader can send a click with no press before it. */
function startOfPress(event: Event): number {
  const isFromPress =
    press !== null &&
    (press.endedAt === null || event.timeStamp - press.endedAt < CLICK_FOLLOWS_MS);
  return isFromPress ? press!.startedAt : event.timeStamp;
}

/**
 * Tells a second tap that was meant for what was there before from a tap on
 * what is there now. `start` it when a control comes on screen. Until `ms`
 * later, `isTooSoon` is true for the click or submit of any press that began
 * before then. That press is lost, not kept for later.
 *
 * It counts from the picture on screen and from the start of the press, so a
 * slow device, a long press and a held Enter key make no difference.
 */
export function useTapGuard(ms = TAP_GUARD_MS) {
  const opensAtRef = useRef(-Infinity);
  const frameRef = useRef(0);

  const start = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    opensAtRef.current = Infinity;
    // The second frame starts when the first one is on screen.
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = requestAnimationFrame(() => {
        opensAtRef.current = performance.now() + ms;
      });
    });
  }, [ms]);
  const isTooSoon = useCallback(
    (event: Event) => startOfPress(event) < opensAtRef.current,
    [],
  );
  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  return useMemo(() => ({ start, isTooSoon }), [start, isTooSoon]);
}
