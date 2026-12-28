import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Order } from '@coffee-shop/shared';
import { formatDay } from '../ui/format';
import { refreshBusinessDays } from './api';

const DAY_RETRY_MS = 10_000;

interface MaybePaidOrders {
  orders: Order[];
  warn: (order: Order) => void;
  /** Hides the warning. The payment is still unknown. */
  dismiss: (clientGeneratedId: string) => void;
  /** The payment is known now. */
  clear: (clientGeneratedId: string) => void;
  isUnknown: (clientGeneratedId: string) => boolean;
  /** False once this warning ended or a newer one took its place. */
  isCurrent: (order: Order) => boolean;
  labelFor: (order: Order) => string;
  messageFor: (order: Order) => string;
}

const MaybePaidOrdersContext = createContext<MaybePaidOrders | null>(null);

export function useMaybePaidOrders(): MaybePaidOrders {
  const value = useContext(MaybePaidOrdersContext);
  if (!value) {
    throw new Error('useMaybePaidOrders needs a MaybePaidOrdersProvider above it.');
  }
  return value;
}

/**
 * The orders whose payment got no reply. It sits above the pages, so a warning
 * outlives Take Order, and below the sign-in, so it ends at sign-out.
 */
export function MaybePaidOrdersProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<{ order: Order; isDismissed: boolean }[]>([]);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const [businessDates, setBusinessDates] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);

  const clear = useCallback((clientGeneratedId: string) => {
    setEntries((current) =>
      current.filter(({ order }) => order.clientGeneratedId !== clientGeneratedId),
    );
  }, []);
  const dismiss = useCallback((clientGeneratedId: string) => {
    setEntries((current) =>
      current.map((entry) =>
        entry.order.clientGeneratedId === clientGeneratedId
          ? { ...entry, isDismissed: true }
          : entry,
      ),
    );
  }, []);
  const warn = useCallback((order: Order) => {
    setEntries((current) => [
      ...current.filter(
        (entry) => entry.order.clientGeneratedId !== order.clientGeneratedId,
      ),
      // A copy, so that each warning can be told from an earlier one.
      { order: { ...order }, isDismissed: false },
    ]);
  }, []);
  const orders = entries
    .filter(({ isDismissed }) => !isDismissed)
    .map(({ order }) => order);

  // Numbers start again each day, so a warning names its day. The order has
  // only the ID of the day, and the connection is often down at this moment.
  const needsDate = orders.some(({ tradingDayId }) => !businessDates[tradingDayId]);
  useEffect(() => {
    if (!needsDate) return;
    let active = true;
    let timer: number | undefined;
    void refreshBusinessDays()
      .then(({ items }) => {
        if (!active) return;
        setBusinessDates(
          Object.fromEntries(items.map((day) => [day.id, day.businessDate])),
        );
      })
      .catch(() => {
        // The warning shows without its day until the next try.
      })
      .finally(() => {
        if (!active) return;
        timer = window.setTimeout(
          () => setAttempt((count) => count + 1),
          DAY_RETRY_MS,
        );
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [needsDate, attempt]);

  const isUnknown = (clientGeneratedId: string) =>
    entries.some(({ order }) => order.clientGeneratedId === clientGeneratedId);
  const isCurrent = useCallback(
    (warned: Order) => entriesRef.current.some(({ order }) => order === warned),
    [],
  );
  const labelFor = (order: Order) => {
    const date = businessDates[order.tradingDayId];
    return `Order #${order.dayOrderNumber}${date ? ` of ${formatDay(date)}` : ''}`;
  };
  const messageFor = (order: Order) =>
    `${labelFor(order)} may already be paid, but this could not be checked. Check Order History before you collect payment again.`;

  return (
    <MaybePaidOrdersContext.Provider
      value={{
        orders,
        warn,
        dismiss,
        clear,
        isUnknown,
        isCurrent,
        labelFor,
        messageFor,
      }}
    >
      {children}
    </MaybePaidOrdersContext.Provider>
  );
}
