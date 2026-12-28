import { useEffect, useRef, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * For a link to one part of a page, such as `/reports#product-sales`. When the
 * part is `ready`, the page scrolls to it and its heading takes the focus.
 *
 * It happens once for each link. A reload, Back and a later change of the page
 * move nothing, and neither does a part that is ready after the person has
 * moved the focus.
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
    // The router calls the first page of a visit "default". That can be a link.
    const isLink = !isBackOrForward || key === 'default';
    waiting.current =
      isLink && hash === `#${part}` ? { focus: document.activeElement } : null;
  }, [hash, isBackOrForward, key, part]);

  useEffect(() => {
    const heading = headingRef.current;
    if (!ready || !heading || !waiting.current) return;
    const { focus } = waiting.current;
    waiting.current = null;
    if (document.activeElement !== focus) return;
    (heading.closest('section') ?? heading).scrollIntoView?.({ block: 'start' });
    heading.focus({ preventScroll: true });
  }, [key, ready]);
  return headingRef;
}
