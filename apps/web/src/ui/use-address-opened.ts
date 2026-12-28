import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * For a page that also keeps its settings in state, such as a half-typed date.
 * Runs `onOpen` when a link, Back or Forward shows this page again, so the
 * address wins. The page's own changes, which `useAddress` numbers, do not run it.
 */
export function useAddressOpened(onOpen: () => void) {
  const location = useLocation();
  const isBackOrForward = useNavigationType() === 'POP';
  const shown = useRef(location);
  useEffect(() => {
    if (shown.current === location) return;
    shown.current = location;
    if (isBackOrForward || location.state?.addressChange === undefined) onOpen();
  }, [location]);
}
