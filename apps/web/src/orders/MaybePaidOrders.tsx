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
import { useUnconfirmedMark } from '../saving/unconfirmed-mark';
import { formatDay } from '../ui/format';
import { useUnloadWarning } from '../ui/use-leave-warning';
import { refreshBusinessDays } from './api';

const DAY_RETRY_MS = 10_000;

interface MaybePaidOrders {
  orders: Order[];
  /** `openedAt` is when the open day was opened. */
  warn: (order: Order, openedAt: string | null) => void;
  /** The open day while a payment is on its way, and null after its answer. */
  setSendingOn: (openedAt: string | null) => void;
  /** A payment without an answer from before the page was closed or reloaded. */
  left: { openedAt: string | null } | null;
  dismissLeft: () => void;
  /** Hides the warning. The payment is still unknown. */
  dismiss: (clientGeneratedId: string) => void;
  /** The payment is known now. */
  clear: (clientGeneratedId: string) => void;
  isUnknown: (clientGeneratedId: string) => boolean;
  /** False once this warning ended or a newer one took its place. */
  isCurrent: (order: Order) => boolean;
  labelFor: (order: Order) => string;
  messageFor: (order: Order) => string;
  /** Orders that may be void, until the person dismisses the reminder. */
  voidReminders: Order[];
  remindOfVoid: (order: Order) => void;
  dismissVoidReminder: (clientGeneratedId: string) => void;
  /** Missing until the list of days has loaded. */
  dateOf: (order: Order) => string | undefined;
}

interface Entry {
  order: Order;
  isDismissed: boolean;
  openedAt: string | null;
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
 * outlives Take Order, and below the sign-in, so it ends at sign-out. A reload
 * loses the orders, so it asks first and leaves a mark.
 */
export function MaybePaidOrdersProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [sendingOn, setSendingOn] = useState<string | null>(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const [businessDates, setBusinessDates] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const [voidReminders, setVoidReminders] = useState<Order[]>([]);
  const dismissVoidReminder = (clientGeneratedId: string) =>
    setVoidReminders((current) =>
      current.filter((one) => one.clientGeneratedId !== clientGeneratedId),
    );
  const remindOfVoid = (order: Order) => {
    dismissVoidReminder(order.clientGeneratedId);
    setVoidReminders((current) => [...current, order]);
  };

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
  const warn = useCallback((order: Order, openedAt: string | null) => {
    setEntries((current) => {
      const isSame = (entry: Entry) =>
        entry.order.clientGeneratedId === order.clientGeneratedId;
      const earlier = current.find(isSame);
      return [
        ...current.filter((entry) => !isSame(entry)),
        {
          // A copy, so that each warning can be told from an earlier one.
          order: { ...order },
          isDismissed: false,
          // A new day can open before the payment is known.
          openedAt: earlier ? earlier.openedAt : openedAt,
        },
      ];
    });
  }, []);
  const shown = entries.filter(({ isDismissed }) => !isDismissed);
  const orders = shown.map(({ order }) => order);
  const isWaiting = sendingOn !== null || shown.length > 0;
  useUnloadWarning(isWaiting);
  const { left, dismissLeft } = useUnconfirmedMark(
    'payment',
    isWaiting ? 'payment' : null,
    sendingOn ?? shown.at(-1)?.openedAt ?? null,
  );

  // Numbers start again each day, so a warning names its day. The order has
  // only the ID of the day, and the connection is often down at this moment.
  const needsDate = [...orders, ...voidReminders].some(
    ({ tradingDayId }) => !businessDates[tradingDayId],
  );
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
  const dateOf = (order: Order): string | undefined =>
    businessDates[order.tradingDayId];
  const labelFor = (order: Order) => {
    const date = dateOf(order);
    return `Order #${order.dayOrderNumber}${date ? ` of ${formatDay(date)}` : ''}`;
  };
  const messageFor = (order: Order) =>
    `${labelFor(order)} may already be paid, but this could not be checked. Check Order History before you collect payment again.`;

  return (
    <MaybePaidOrdersContext.Provider
      value={{
        orders,
        warn,
        setSendingOn,
        left,
        dismissLeft,
        dismiss,
        clear,
        isUnknown,
        isCurrent,
        labelFor,
        messageFor,
        voidReminders,
        remindOfVoid,
        dismissVoidReminder,
        dateOf,
      }}
    >
      {children}
    </MaybePaidOrdersContext.Provider>
  );
}
