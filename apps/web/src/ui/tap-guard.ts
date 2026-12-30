import { useCallback, useEffect, useMemo, useRef } from 'react';

/** For a control that comes under the finger: longer than a double tap takes. */
export const TAP_GUARD_MS = 700;

/** A lost press starts this wait, so a run of quick taps stays lost to its end. */
const PAUSE_MS = 500;

/** A click comes this soon after the finger or the key goes up. */
const CLICK_FOLLOWS_MS = 500;

/** `startedAt` and `endedAt` are the time of the event, not of its handling. */
type Press = {
  startedAt: number;
  /** The last sign of it: its end, or the last repeat of a held key. */
  endedAt: number;
  /** When that sign was handled. Its click is handled right after it. */
  handledAt: number;
  hasClicked: boolean;
};

/** The press that goes on now, or the last one. A held key stays one press. */
let press: Press | null = null;

const begin = (event: Event): Press =>
  (press = {
    startedAt: event.timeStamp,
    endedAt: event.timeStamp,
    handledAt: performance.now(),
    hasClicked: false,
  });
const goOn = (event: Event) => {
  if (!press) return;
  press.endedAt = event.timeStamp;
  press.handledAt = performance.now();
};
const isRecent = (one: Press) => performance.now() - one.handledAt < CLICK_FOLLOWS_MS;

document.addEventListener('pointerdown', begin, true);
document.addEventListener('pointerup', goOn, true);
document.addEventListener('pointercancel', goOn, true);
document.addEventListener(
  'keydown',
  (event) => {
    if (!event.repeat || !press) {
      begin(event);
      return;
    }
    goOn(event);
    press.hasClicked = false;
  },
  true,
);
document.addEventListener('keyup', goOn, true);
// A screen reader can send a click with no press before it, and a browser can
// leave out the end of a press. Such a click is a press of its own.
document.addEventListener(
  'click',
  (event) => {
    const own = press && !press.hasClicked && isRecent(press) ? press : begin(event);
    own.hasClicked = true;
  },
  true,
);
window.addEventListener('blur', () => (press = null));

/**
 * Tells a second tap that was meant for what was there before from a tap on
 * what is there now. `start` it when a control comes on screen. Until `ms`
 * later, `isTooSoon` is true for the click or submit of any press that began
 * before then, and after that for any press that began less than half a second
 * after a lost one ended. A lost press is not kept for later.
 *
 * It counts from the picture on screen and from the start of the press, so a
 * slow device, a long press and a held Enter key make no difference.
 */
export function useTapGuard(ms = TAP_GUARD_MS) {
  const opensAtRef = useRef(-Infinity);
  const lostRef = useRef<Press | null>(null);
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
  const isTooSoon = useCallback((event: Event) => {
    const now = press && isRecent(press) ? press : begin(event);
    const lost = lostRef.current;
    const isLost =
      now.startedAt < opensAtRef.current ||
      (lost !== null && (now === lost || now.startedAt - lost.endedAt < PAUSE_MS));
    if (isLost) lostRef.current = now;
    return isLost;
  }, []);
  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  return useMemo(() => ({ start, isTooSoon }), [start, isTooSoon]);
}
