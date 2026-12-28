import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveCashier } from '@coffee-shop/shared';
import { getActiveCashier } from './api';
import { onSavedWithoutCashier } from './saved-without-cashier';

export const CASHIER_LOST_NOTICE =
  'Choose the cashier again. If the PIN was changed, enter the new one.';

/**
 * Reads the active cashier again when the name on the till may be out of date.
 * A PIN change on another device ends the selection, and nothing tells the till
 * (ADR 0022).
 */
export function useCashierRecheck({
  deviceId,
  activeCashier,
  setActiveCashier,
  setActiveLoadError,
}: {
  deviceId: string;
  activeCashier: ActiveCashier | null;
  setActiveCashier: (cashier: ActiveCashier | null) => void;
  setActiveLoadError: (failed: boolean) => void;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const shownRef = useRef(activeCashier);

  useEffect(() => {
    shownRef.current = activeCashier;
    if (activeCashier !== null) setNotice(null);
  }, [activeCashier]);

  const recheckCashier = useCallback(async () => {
    const shown = shownRef.current;
    try {
      const cashier = await getActiveCashier(deviceId);
      // Someone chose or cleared a cashier while this answer was coming.
      if (shownRef.current !== shown) return;
      setActiveLoadError(false);
      if (cashier?.id === shown?.id) return;
      setActiveCashier(cashier);
      if (cashier === null) setNotice(CASHIER_LOST_NOTICE);
    } catch {
      if (shownRef.current === shown) setActiveLoadError(true);
    }
  }, [deviceId, setActiveCashier, setActiveLoadError]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void recheckCashier();
    };
    document.addEventListener('visibilitychange', onVisible);
    const stopListening = onSavedWithoutCashier(() => {
      // With no name on the till, a save without a cashier is expected.
      if (shownRef.current !== null) void recheckCashier();
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      stopListening();
    };
  }, [recheckCashier]);

  const dismissCashierNotice = useCallback(() => setNotice(null), []);

  return { cashierNotice: notice, dismissCashierNotice, recheckCashier };
}
