import { useEffect, useRef } from 'react';
import { checkConnection } from '../auth/session-fetch';
import { useConnectionNotice, type ConnectionNotice } from './connection-state';

const CHECK_EVERY_MS = 5_000;

/**
 * What to say about the connection. While there is none, it asks the server
 * again, so the notice goes by itself on a page that sends nothing.
 */
export function useConnectionWatch(): ConnectionNotice {
  const notice = useConnectionNotice();

  useEffect(() => {
    if (notice !== 'noConnection') return;
    let isChecking = false;
    const timer = window.setInterval(() => {
      if (isChecking || document.hidden) return;
      isChecking = true;
      void checkConnection().then(() => {
        isChecking = false;
      });
    }, CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [notice]);

  return notice;
}

/** Runs `onReturn` when the connection is back, to load what is missing. */
export function useConnectionReturn(onReturn: () => void): void {
  const notice = useConnectionNotice();
  const wasOffline = useRef(false);
  const latest = useRef(onReturn);
  useEffect(() => {
    latest.current = onReturn;
  });
  useEffect(() => {
    if (notice === 'noConnection') wasOffline.current = true;
    if (notice !== null || !wasOffline.current) return;
    wasOffline.current = false;
    latest.current();
  }, [notice]);
}
