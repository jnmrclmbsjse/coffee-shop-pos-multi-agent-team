import { useEffect, useRef, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const hasArrived = () =>
  (window.history.state as { arrived?: boolean } | null)?.arrived === true;

/**
 * For a link to one part of a page, such as `/reports#product-sales`. When the
 * part is `ready`, the page scrolls to it and its heading takes the focus.
 *
 * It happens once for each link. A reload, Back and a later change of the page
 * move nothing, and neither does a part that is ready after the person has
 * moved the focus. The browser keeps the mark with the page in its history, so
 * a reload finds it too.
 */
export function useArrival(
  part: string,
  ready: boolean,
): RefObject<HTMLHeadingElement | null> {
  const { hash, key } = useLocation();
  const isBackOrForward = useNavigationType() === 'POP';
  const headingRef = useRef<HTMLHeadingElement>(null);
  const waiting = useRef<{ focus: Element | null } | null>(null);

  useEffect(() => {
    // The first page of a tab counts as "POP" too, and that can be a link.
    const isLink = !isBackOrForward || (key === 'default' && !hasArrived());
    waiting.current =
      isLink && hash === `#${part}` ? { focus: document.activeElement } : null;
  }, [hash, isBackOrForward, key, part]);

  useEffect(() => {
    const heading = headingRef.current;
    if (!ready || !heading || !waiting.current) return;
    const { focus } = waiting.current;
    waiting.current = null;
    window.history.replaceState({ ...window.history.state, arrived: true }, '');
    if (document.activeElement !== focus) return;
    (heading.closest('section') ?? heading).scrollIntoView?.({ block: 'start' });
    heading.focus({ preventScroll: true });
  }, [key, ready]);
  return headingRef;
}
