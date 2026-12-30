import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  DAY_TOTAL_TOO_LARGE,
  OrderStatus,
  ServiceType,
  type CatalogCategorySummary,
  type CompleteOrderInput,
  type LineItem,
  type Order,
  type Product,
  type UpdateOrderLineInput,
  type VoidedOrder,
} from '@coffee-shop/shared';
import { getDeviceId } from '../auth/device';
import {
  listCategories,
  listProducts,
  updateProductAvailability,
} from '../catalog/api';
import { hasWaitedEnough } from '../connection/fetch-answer';
import { isRefusal } from '../saving/save-failure';
import { useUnconfirmedMark } from '../saving/unconfirmed-mark';
import { StaffPageTitle } from '../staff/StaffPageTitle';
import {
  dayKeyOf,
  useStaffWorkspaceBusinessDay,
  type TillBusinessDay,
} from '../staff/StaffWorkspace';
import {
  addOrderLine,
  completeOrder,
  createOrder,
  decrementOrderLine,
  incrementOrderLine,
  getOrder,
  gotNoAnswer,
  listParkedOrders,
  OrderCaptureApiError,
  removeOrderLine,
  updateOrder,
  updateOrderLine,
} from './api';
import { plainMessage } from './plain-message';
import { ChargeSheet, CompletedOrderDialog } from './OrderSettlementDialogs';
import { isVoidUnanswered, mayBeVoidText, VoidOrderDialog } from './VoidOrderDialog';
import { EditItemDialog } from './EditItemDialog';
import { useMaybePaidOrders } from './MaybePaidOrders';
import { OrderBar } from './OrderBar';
import { OrderPanel } from './OrderPanel';
import { lineSummary } from './orderText';
import { ParkedOrdersDialog } from './ParkedOrdersDialog';
import type { RemoveOrderOutcome } from './RemoveOrderDialog';
import { ProductList } from './ProductList';
import {
  changedChoices,
  choicesOf,
  compareLine,
  compareValue,
  type LineChoices,
  type StoredValue,
} from './stored-value';
import { Button, buttonClass } from '../ui/Button';
import { useLeaveWarning } from '../ui/use-leave-warning';
import { shopDate } from '../reporting/format';
import { formatDay, formatTime } from '../ui/format';
import { useTapGuard } from '../ui/tap-guard';
import { scrollUnderHeader } from '../ui/under-header';
import { PHONE, useMediaQuery } from '../ui/useMediaQuery';
import './take-order.css';

/** Close Day sends staff here to take payment for one of its unpaid orders. */
export interface TakeOrderNavigation {
  resumeOrderId?: string;
  isFromCloseDay?: boolean;
}

type OrderWindow = 'charge' | 'completed' | 'void' | 'parked' | null;

function newClientGeneratedId(): string {
  return globalThis.crypto.randomUUID();
}

/** The order in the panel. A queued change keeps the one it was tapped on. */
interface Draft {
  clientId: string;
  order: Order | null;
  /** Set when the order no longer exists, so the taps after it are skipped. */
  isGone?: boolean;
  /**
   * Values that can be stored after saves without an answer: the one before
   * them, then each one that was sent. Empty when it is known.
   */
  tries: Record<OrderDetail, string[]>;
}

type OrderDetail = 'customerName' | 'serviceType';

function newDraft(
  clientId = newClientGeneratedId(),
  order: Order | null = null,
): Draft {
  return { clientId, order, tries: { customerName: [], serviceType: [] } };
}

/** The "Edit item" window: the line as it was then, and what was sent since. */
interface LineEdit {
  opened: LineChoices;
  tries: UpdateOrderLineInput[];
}

/** For a change that sets a value, where a repeat could undo another till's. */
interface Setting {
  compare: (stored: Order) => StoredValue;
  /** An earlier try got no answer, so the order is read before this one. */
  isRepeat: boolean;
}

interface SendResult {
  order: Order | null;
  isConfirmed: boolean;
  isChangedElsewhere?: boolean;
}

/** Stays through the next taps, until staff dismiss it or the order is paid. */
interface OrderWarning {
  clientId: string;
  text: string;
  /** Null when nobody knows if the order is stored. */
  order: Order | null;
  /** The day of the order was closed, so nothing is left to confirm. */
  isSettled: boolean;
}

function orderErrorMessage(error: unknown): string {
  return error instanceof OrderCaptureApiError
    ? plainMessage(error.message)
    : 'The order change could not be saved. Try again.';
}

function isNotFound(error: unknown): boolean {
  return error instanceof OrderCaptureApiError && error.status === 404;
}

const NO_CONNECTION_MESSAGE =
  'No reply from the shop system. Your last change may not be saved. Tap Try again before you take payment.';
const LEAVE_WARNING =
  'Your last change to this order may not be saved yet. If you leave, open the order again from Parked and check the items before you take payment. Leave this page?';
/** After the page was closed or left, so only the order can tell. */
const LEFT_UNCONFIRMED_MESSAGE =
  'Your last change to an order may not be saved. Open the order from Parked and check the items before you take payment.';
/** The same, when the day of that order was closed in between. */
const LEFT_BEFORE_CLOSE_MESSAGE =
  'Your last change to an order may not be saved, and its business day was closed after that. Check Order History before you enter the order again.';
const EDIT_NOT_CONFIRMED_MESSAGE =
  'We could not confirm that this change was saved. Tap Save line again: it will not be saved twice.';
const REMOVAL_NOT_CONFIRMED_MESSAGE =
  'We could not confirm that this item was removed. Tap Remove again.';
// The server starts an order once, so this second tap cannot add a second item.
const FIRST_ITEM_NOT_CONFIRMED_MESSAGE =
  'We could not confirm that the item was added. Tap it again: it will not be added twice.';
const DISCARDED_NOT_CONFIRMED_MESSAGE =
  'The item may be saved in a parked order. Check Parked before you add it again.';
const ITEM_GONE_MESSAGE =
  'This item is no longer in the order, so your change was not saved.';

function notConfirmedMessage({ dayOrderNumber }: Order): string {
  return `We could not confirm your last change to Order #${dayOrderNumber}. Check the items before you take payment.`;
}

function closedSinceMessage(order: Order | null): string {
  return order
    ? `Your last change to Order #${order.dayOrderNumber} may not be saved, and its business day was closed after that. Check Order History before you enter it again.`
    : 'Your last item may be saved in an order, and its business day was closed after that. Check Order History before you add it again.';
}

/** An API older than this page gives no ID, so then the dates must be equal. */
function isOfDay(
  { tradingDayId }: Order,
  orderDate: string | undefined,
  day: TillBusinessDay,
): boolean {
  if (!day.isOpen) return false;
  return day.id ? day.id === tradingDayId : day.businessDate === orderDate;
}

/** Staff can void only orders of the open day. The owner can void any order. */
function mayBeVoidMessage(
  order: Order,
  orderDate: string | undefined,
  openDay: TillBusinessDay,
): string {
  const { dayOrderNumber } = order;
  if (isOfDay(order, orderDate, openDay)) {
    return mayBeVoidText(
      dayOrderNumber,
      openDay.businessDate!,
      'Open Order History and check it.',
    );
  }
  const number = `#${dayOrderNumber}`;
  const name = `${number} of ${orderDate ? formatDay(orderDate) : 'another day'}`;
  const openDate = openDay.isOpen ? openDay.businessDate : null;
  return [
    `Order ${name} may already be void.`,
    openDate &&
      `Do not void order ${number} of ${openDate === shopDate() ? 'today' : formatDay(openDate)}.`,
    `Ask the owner to check order ${name}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Differs after a reopening too: the day was closed, so its orders are settled. */
function orderMarkOf(day: TillBusinessDay | null): string | null {
  if (!day?.openedAt) return null;
  return [day.openedAt, day.reopening?.id].filter(Boolean).join();
}

function changedElsewhereMessage({ dayOrderNumber }: Order): string {
  return `Another till changed the same item in Order #${dayOrderNumber}, so your change may not be saved. Check the items before you take payment.`;
}

function detailNotConfirmedMessage(
  { dayOrderNumber }: Order,
  detail: OrderDetail,
): string {
  return detail === 'customerName'
    ? `The customer name of Order #${dayOrderNumber} may not be saved. Enter it again.`
    : `The order type of Order #${dayOrderNumber} may not be saved. Choose it again.`;
}

function detailChangedElsewhereMessage(
  { dayOrderNumber }: Order,
  detail: OrderDetail,
): string {
  const what = detail === 'customerName' ? 'customer name' : 'order type';
  return `Another till changed the ${what} of Order #${dayOrderNumber}. Check it.`;
}

const NOT_PARKED_MESSAGE =
  'That order is not parked any more. Check Order History: it may already be paid or removed.';

const ORDER_REMOVED_MESSAGE = 'This order was removed. Start a new order.';

/** The payment can be stored even when its reply never came. */
function gotNoReply(error: unknown): boolean {
  return (
    !(error instanceof OrderCaptureApiError) ||
    [502, 503, 504].includes(error.status)
  );
}

const PAYMENT_NO_REPLY_MESSAGE =
  'No reply from the shop system. The payment may already be saved. Tap Complete again to check. It will not charge twice.';
const PAYMENT_LEAVE_WARNING =
  'A payment may already be saved. If you leave, check Order History before you collect it again. Leave this page?';
/** After the page was closed or reloaded, so nobody knows which order it was. */
const LEFT_PAYMENT_MESSAGE =
  'An earlier payment may already be saved. Check Order History before you collect a payment again.';
const EARLIER_DAY_PAYMENT_MESSAGE =
  'A payment from an earlier day may already be saved. Do not collect it again. Ask the owner to check that day.';
const OTHER_DAY_PAYMENT_MESSAGE =
  'A payment from another day may already be saved. Do not collect it again. Ask the owner to check that day.';
const STILL_NO_ANSWER_MESSAGE = 'Still no answer. Try again later.';
const DAY_CLOSED_MESSAGE =
  'The business day has been closed. Open a business day before the next order.';
/** A day closes only without unpaid orders, so another till settled this one. */
function dayClosedWithOrderMessage({ dayOrderNumber }: Order): string {
  return `The business day has been closed. Check order #${dayOrderNumber} in Order History before you enter it again: it may already be paid.`;
}

function otherDayOrderMessage({ dayOrderNumber }: Order): string {
  return `An earlier business day is open again, so this is a new order. Check order #${dayOrderNumber} in Order History before you enter it again: it may already be paid.`;
}

function discardedMessage(order: Order): string {
  return `Order #${order.dayOrderNumber} was discarded and can no longer be opened.`;
}

/** Worded to stay true for an order that was paid and then voided. */
function alreadyPaidMessage(order: Order): string {
  return `Order #${order.dayOrderNumber} was already charged. Do not collect payment for it again. Check Order History.`;
}

function TakeOrderState({
  heading,
  isWarning = false,
  warnings,
  children,
  ...rest
}: {
  heading: string;
  isWarning?: boolean;
  /** Payment warnings, which the cashier must see on every page state. */
  warnings: ReactNode;
  children: ReactNode;
  'aria-live'?: 'polite';
}) {
  return (
    <main id="staff-main" className="take-order-state" {...rest}>
      <StaffPageTitle>Take order</StaffPageTitle>
      {warnings}
      <div>
        {isWarning && (
          <span className="take-order-state-icon" aria-hidden="true">!</span>
        )}
        <h2>{heading}</h2>
        {children}
      </div>
    </main>
  );
}

export function TakeOrderPage() {
  const {
    businessDay,
    businessDayLoadError,
    retryBusinessDay,
    refreshBusinessDay,
  } = useStaffWorkspaceBusinessDay();
  const dayKey = dayKeyOf(businessDay);
  const deviceIdRef = useRef<string | null>(null);
  const orderHeadingRef = useRef<HTMLHeadingElement>(null);
  const orderActionsRef = useRef<HTMLDivElement>(null);
  const productsRef = useRef<HTMLElement>(null);
  /** Where the products were when the bar opened the order. */
  const productsPlaceRef = useRef(0);
  /** Where a phone goes next. A new object each time, so the same place counts again. */
  const [destination, setDestination] = useState<{
    part: 'order' | 'products';
  } | null>(null);
  const [parkedOpenedFromBar, setParkedOpenedFromBar] = useState(false);
  const [messagesHeight, setMessagesHeight] = useState(0);
  const isPhone = useMediaQuery(PHONE);
  const completionInFlightRef = useRef(false);
  const completionIdRef = useRef<string | null>(null);
  const paymentIsUnknownRef = useRef(false);
  // Queued changes read these, because they can run before the page renders.
  const draftRef = useRef<Draft | null>(null);
  const customerNameRef = useRef('');
  const serviceTypeRef = useRef(ServiceType.DINE_IN);
  const changesRef = useRef<Promise<unknown>>(Promise.resolve());
  const togglingRef = useRef(new Set<string>());
  const lineEditRef = useRef<LineEdit | null>(null);
  /** The open day that the order on the screen was last compared with. */
  const [seenDay, setSeenDay] = useState<TillBusinessDay | null>(null);
  const dayOpenedAt = seenDay?.openedAt ?? null;
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [parkedOrders, setParkedOrders] = useState<Order[]>([]);
  const [order, setOrderState] = useState<Order | null>(null);
  /** Nobody knows if the first item, and with it the order, is stored. */
  const [firstItemIsUnknown, setFirstItemIsUnknown] = useState(false);
  const [customerName, setCustomerNameState] = useState('');
  const [serviceType, setServiceTypeState] = useState(ServiceType.DINE_IN);
  const [unsavedLines, setUnsavedLines] = useState(0);
  const [editedLineId, setEditedLineId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [openWindow, setOpenWindow] = useState<OrderWindow>(null);
  const [voidRecord, setVoidRecord] = useState<VoidedOrder | null>(null);
  /** The order that Close Day waits for. */
  const [closeDayOrderId, setCloseDayOrderId] = useState<string | null>(null);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const [isRequesting, setIsRequesting] = useState(true);
  const [requestedDayKey, setRequestedDayKey] = useState<string | null>(null);
  /** True from the first drawing of a day, before its request starts. */
  const isLoading =
    isRequesting || (dayKey !== null && dayKey !== requestedDayKey);
  const [loadError, setLoadError] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Kept apart from errors, which the next tap clears. */
  const {
    orders: maybePaidOrders,
    warn: warnMaybePaid,
    setSendingOn,
    left: leftPayment,
    dismissLeft: dismissLeftPayment,
    dismiss: dismissMaybePaid,
    clear: clearMaybePaid,
    isUnknown: isMaybePaid,
    isCurrent: isCurrentWarning,
    labelFor: maybePaidLabel,
    messageFor: maybePaidMessage,
    voidReminders,
    remindOfVoid,
    dismissVoidReminder,
    dateOf,
  } = useMaybePaidOrders();
  const [checkResults, setCheckResults] = useState<
    { id: string; label: string; text: string }[]
  >([]);
  const removeCheckResult = (id: string) =>
    setCheckResults((results) => results.filter((result) => result.id !== id));
  const [checkedAgainId, setCheckedAgainId] = useState<string | null>(null);
  /** One for each order. */
  const [orderWarnings, setOrderWarnings] = useState<OrderWarning[]>([]);
  /** A change that nothing answered. The order waits until the server does. */
  const [unanswered, setUnanswered] = useState<{
    retry: () => void;
    isRetrying: boolean;
  } | null>(null);
  // After this window closes, the warning stays above the pages.
  const isPaying =
    pendingAction === 'complete-order' ||
    (openWindow === 'charge' &&
      order !== null &&
      isMaybePaid(order.clientGeneratedId));
  useLeaveWarning(
    isPaying || unsavedLines > 0,
    isPaying ? PAYMENT_LEAVE_WARNING : LEAVE_WARNING,
  );
  const { left, dismissLeft } = useUnconfirmedMark(
    'order',
    unsavedLines > 0 ||
      firstItemIsUnknown ||
      orderWarnings.some(({ isSettled }) => !isSettled)
      ? 'order'
      : null,
    orderMarkOf(seenDay),
  );

  if (deviceIdRef.current === null) deviceIdRef.current = getDeviceId();
  draftRef.current ??= newDraft();

  /** Park, Charge and Resume wait until every tap is saved. */
  const isBusy = pendingAction !== null || unsavedLines > 0;
  const retryChange = () => {
    if (!unanswered || unanswered.isRetrying) return;
    setUnanswered({ ...unanswered, isRetrying: true });
    unanswered.retry();
  };
  const dayIsClosed = businessDay !== null && !businessDay.isOpen;
  /** Never taken off the screen by a day that another tablet closed. */
  const isInUse = order !== null || openWindow !== null || isBusy;

  const setOrder = (next: Order | null) => {
    draftRef.current!.order = next;
    setOrderState(next);
  };
  const setCustomerName = (next: string) => {
    customerNameRef.current = next;
    setCustomerNameState(next);
  };
  const setServiceType = (next: ServiceType) => {
    serviceTypeRef.current = next;
    setServiceTypeState(next);
  };

  useEffect(() => {
    document.title = 'Take Order · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    if (message === null) return;
    const timeout = window.setTimeout(() => setMessage(null), 3_000);
    return () => window.clearTimeout(timeout);
  }, [message]);

  const loadWorkspace = useCallback(async () => {
    setRequestedDayKey(dayKey);
    if (!businessDay?.isOpen) {
      setIsRequesting(false);
      return;
    }
    setIsRequesting(true);
    setLoadError(false);
    setErrorMessage(null);
    try {
      const [nextCategories, nextProducts, nextParkedOrders] =
        await Promise.all([
          listCategories(),
          listProducts({ active: true, sort: 'category' }),
          listParkedOrders(),
        ]);
      const activeCategories = nextCategories.filter((category) => category.active);
      setCategories(activeCategories);
      setProducts(nextProducts.filter((product) => product.active));
      setParkedOrders(nextParkedOrders);
      setHasLoaded(true);
    } catch {
      setLoadError(true);
    } finally {
      setIsRequesting(false);
    }
  }, [dayKey]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const clearDraft = (reuseClientId: boolean) => {
    if (!reuseClientId) draftRef.current = newDraft();
    setFirstItemIsUnknown(false);
    setOrder(null);
    setCustomerName('');
    setServiceType(ServiceType.DINE_IN);
    setEditedLineId(null);
    setOpenWindow(null);
    setVoidRecord(null);
    setSettlementError(null);
    completionIdRef.current = null;
    paymentIsUnknownRef.current = false;
  };

  /** Asks if a payment without a reply was saved, and shows the order if so. */
  const checkPayment = async (
    unsure: Order,
  ): Promise<'paid' | 'unpaid' | 'discarded' | 'unknown'> => {
    setPendingAction('check-payment');
    try {
      // A change that is still saving would make this answer an old one.
      await changesRef.current;
      const current = await getOrder(unsure.clientGeneratedId);
      paymentIsUnknownRef.current = false;
      clearMaybePaid(current.clientGeneratedId);
      setOrder(current);
      if (current.status === OrderStatus.PARKED) return 'unpaid';
      removeFromParkedList(current.id);
      clearWarningsOf(current);
      setOpenWindow('completed');
      setMessage(`Order #${current.dayOrderNumber} completed.`);
      return 'paid';
    } catch (error) {
      if (isNotFound(error)) {
        removeFromParkedList(unsure.id);
        clearWarningsOf(unsure);
        clearDraft(false);
        setErrorMessage(discardedMessage(unsure));
        return 'discarded';
      }
      warnMaybePaid(unsure, dayOpenedAt);
      return 'unknown';
    } finally {
      setSettlementError(null);
      setPendingAction(null);
    }
  };

  // A tablet can stay on this page overnight, or sleep through the change of
  // day. It decides when nothing is saving, because only then is it known which
  // order is on the screen.
  useEffect(() => {
    if (!businessDay?.isOpen || isBusy) return;
    const { id, openedAt, reopening } = businessDay;
    const previousKey = dayKeyOf(seenDay);
    setSeenDay(businessDay);
    // The orders of another day are not in Parked.
    if (left && !reopening && left.openedAt !== openedAt) dismissLeft();
    if (previousKey === null || previousKey === dayKey) return;
    const isOfOpenDay = (stored: Order) =>
      id
        ? stored.tradingDayId === id
        : Date.parse(stored.recordedAt) >= Date.parse(openedAt!);
    // Order numbers start again, so an old warning would name another order.
    // A day closes only without unpaid orders, so after a reopening the warned
    // order is not in Parked, and staff could enter it a second time.
    setOrderWarnings((current) =>
      current.flatMap((warning): OrderWarning[] => {
        const { order: warned } = warning;
        const isStillOpen =
          warned !== null &&
          isOfOpenDay(warned) &&
          (!reopening ||
            Date.parse(warned.recordedAt) >= Date.parse(reopening.reopenedAt));
        if (isStillOpen) return [warning];
        if (!reopening || warning.isSettled) return [];
        return [{ ...warning, text: closedSinceMessage(warned), isSettled: true }];
      }),
    );
    const current = draftRef.current!.order;
    // Paid, so it still shows the change due. Or started in the new day, before
    // this page knew about it.
    const isKept =
      current !== null &&
      (current.status === OrderStatus.COMPLETED ||
        isOfOpenDay(current));
    if (isKept) return;
    setErrorMessage(null);
    const startEmpty = () => {
      clearDraft(false);
      if (!current) return;
      if (reopening) {
        warnAbout(current, otherDayOrderMessage(current), true);
      } else {
        setMessage('A new business day is open, so this is a new order.');
      }
    };
    if (!current || !paymentIsUnknownRef.current) {
      startEmpty();
      return;
    }
    void checkPayment(current).then((payment) => {
      if (payment !== 'paid') startEmpty();
    });
  }, [dayKey, isBusy]);

  // Another till may have changed the day since the last look. Asked when the
  // screen is ready for a new order, and again when one has started.
  const hasOrder = order !== null;
  const hadOrderRef = useRef(hasOrder);
  useEffect(() => {
    if (hadOrderRef.current === hasOrder) return;
    hadOrderRef.current = hasOrder;
    refreshBusinessDay();
  }, [hasOrder, refreshBusinessDay]);

  const removeFromParkedList = (orderId: string) => {
    setParkedOrders((current) =>
      current.filter((candidate) => candidate.id !== orderId),
    );
  };

  const warnAbout = (warned: Order, text: string, isSettled = false) =>
    setOrderWarnings((current) => [
      ...current.filter(({ clientId }) => clientId !== warned.clientGeneratedId),
      { clientId: warned.clientGeneratedId, text, order: warned, isSettled },
    ]);
  const dismissWarning = (dismissed: string) =>
    setOrderWarnings((current) =>
      current.filter(({ clientId }) => clientId !== dismissed),
    );
  const clearDetailMessage = (of: Order, detail: OrderDetail) =>
    setErrorMessage((current) =>
      current === detailNotConfirmedMessage(of, detail) ? null : current,
    );

  /** What they ask staff to check can no longer change. */
  const clearWarningsOf = (settled: Order) => {
    dismissWarning(settled.clientGeneratedId);
    clearMaybePaid(settled.clientGeneratedId);
    clearDetailMessage(settled, 'customerName');
    clearDetailMessage(settled, 'serviceType');
  };

  const showOrder = (draft: Draft, next: Order) => {
    const before = draft.order;
    draft.order = next;
    for (const detail of ['customerName', 'serviceType'] as const) {
      const tries = draft.tries[detail];
      if (tries.length === 0 || tries.at(-1) !== (next[detail] ?? '')) continue;
      tries.length = 0;
      clearDetailMessage(next, detail);
    }
    if (next.status !== OrderStatus.PARKED) {
      removeFromParkedList(next.id);
      clearWarningsOf(next);
    }
    // The order may have been parked while its name was saving.
    if (draftRef.current !== draft) return;
    setFirstItemIsUnknown(false);
    // Keep a name that is still being typed.
    if (customerNameRef.current.trim() === (before?.customerName ?? '')) {
      setCustomerName(next.customerName ?? '');
    }
    setOrder(next);
    setServiceType(next.serviceType);
  };

  /** Its ID is never used again: the server refuses it. */
  const dropDraft = (draft: Draft) => {
    draft.isGone = true;
    if (draft.order) {
      removeFromParkedList(draft.order.id);
      clearWarningsOf(draft.order);
    }
    if (draftRef.current === draft) clearDraft(false);
    setErrorMessage(ORDER_REMOVED_MESSAGE);
  };

  /**
   * Sends a change until it is known what the server stored. A repeat is safe,
   * because it has the same ID and content. Returns `isConfirmed: false` with
   * the order as it was read when the change itself never got an answer.
   */
  const sendUntilKnown = async (
    draft: Draft,
    send: () => Promise<Order | null>,
    waitForAnswer: boolean,
  ): Promise<SendResult> => {
    /** Throws when it is not known what is stored. */
    const findOut = async (sends: number): Promise<SendResult> => {
      for (; sends > 0; sends -= 1) {
        try {
          return { order: await send(), isConfirmed: true };
        } catch (error) {
          if (!gotNoAnswer(error) || hasWaitedEnough(error)) throw error;
        }
      }
      let stored: Order | null = null;
      try {
        stored = await getOrder(draft.clientId);
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
      // A request on its way can still arrive after this read, so only an
      // answer to the change itself is certain.
      try {
        return { order: await send(), isConfirmed: true };
      } catch (error) {
        if (!gotNoAnswer(error)) throw error;
      }
      return { order: stored, isConfirmed: false };
    };
    try {
      for (let sends = 2; ; sends = 1) {
        try {
          return await findOut(sends);
        } catch (error) {
          if (!gotNoAnswer(error) || !waitForAnswer) throw error;
        }
        await new Promise<void>((retry) =>
          setUnanswered({ retry, isRetrying: false }),
        );
      }
    } finally {
      setUnanswered(null);
    }
  };

  /**
   * The same for a change that sets a value. Another till can have set it too,
   * so the order is read before each repeat.
   */
  const setUntilKnown = async (
    draft: Draft,
    send: () => Promise<Order | null>,
    waitForAnswer: boolean,
    { compare, isRepeat }: Setting,
  ): Promise<SendResult> => {
    // After one whole wait staff get the message before anything else is asked.
    let mustAskStaff = false;
    const trySend = async () => {
      try {
        return { order: await send(), isConfirmed: true };
      } catch (error) {
        mustAskStaff = hasWaitedEnough(error);
        if (!gotNoAnswer(error) || (mustAskStaff && !waitForAnswer)) throw error;
        return null;
      }
    };
    const readOrder = async (): Promise<Order | null> => {
      for (;;) {
        if (mustAskStaff) {
          await new Promise<void>((retry) =>
            setUnanswered({ retry, isRetrying: false }),
          );
        }
        try {
          return await getOrder(draft.clientId);
        } catch (error) {
          if (isNotFound(error)) return null;
          if (!gotNoAnswer(error) || !waitForAnswer) throw error;
          mustAskStaff = true;
        }
      }
    };
    try {
      const first = isRepeat ? null : await trySend();
      if (first) return first;
      for (let isLast = false; ; isLast = true) {
        const stored = await readOrder();
        const state = stored && compare(stored);
        const isOpen = stored?.status === OrderStatus.PARKED;
        if (isLast || !isOpen || state !== 'unchanged') {
          return {
            order: stored,
            isConfirmed: state === 'saved',
            isChangedElsewhere: state === 'changedElsewhere',
          };
        }
        const repeated = await trySend();
        if (repeated) return repeated;
      }
    } finally {
      setUnanswered(null);
    }
  };

  /** Shows what is stored when the server refused because the page is behind. */
  const showWhyRefused = async (
    draft: Draft,
    error: unknown,
    reportError: (message: string) => void,
  ) => {
    if (!(error instanceof OrderCaptureApiError)) {
      reportError(orderErrorMessage(error));
      return;
    }
    if (error.reason === 'SAVED_ENTRY_REMOVED') {
      dropDraft(draft);
      return;
    }
    const wasStarted = draft.order === null && error.savedId !== null;
    const pageIsBehind = [404, 409].includes(error.status);
    if (!wasStarted && !(pageIsBehind && draft.order)) {
      reportError(error.message);
      return;
    }
    let current: Order;
    try {
      current = await getOrder(draft.clientId);
    } catch (readError) {
      if (isNotFound(readError)) dropDraft(draft);
      else reportError(error.message);
      return;
    }
    showOrder(draft, current);
    if (current.status !== OrderStatus.PARKED) {
      setErrorMessage(alreadyPaidMessage(current));
    } else if (wasStarted) {
      const items = current.lines.map(lineSummary).join('; ');
      setErrorMessage(
        `This order was already started. It has: ${items}. Your last tap was not added. Tap the item again if you need it.`,
      );
    } else {
      reportError(error.message);
    }
  };

  /**
   * Saves changes one at a time, in the order they were tapped, so a fast tap
   * waits its turn instead of being dropped. `change` gets the order as the
   * changes before it left it, and returns undefined when nothing is left to
   * do. What it returns can be sent again, so it must not read the page.
   */
  const queueChange = (
    change: (draft: Draft) => (() => Promise<Order | null>) | undefined,
    {
      reportError = setErrorMessage,
      waitForAnswer = true,
      reportNotConfirmed = (stored) =>
        warnAbout(stored, notConfirmedMessage(stored)),
      setting,
    }: {
      reportError?: (message: string) => void;
      /** False for the name and type, which do not change the amount due. */
      waitForAnswer?: boolean;
      reportNotConfirmed?: (stored: Order, isChangedElsewhere: boolean) => void;
      setting?: (draft: Draft) => Setting;
    } = {},
  ): Promise<boolean> => {
    const draft = draftRef.current!;
    setErrorMessage(null);
    setMessage(null);
    const run = async () => {
      if (draft.isGone) return false;
      if (draft.order && draft.order.status !== OrderStatus.PARKED) return false;
      const before = draft.order;
      try {
        const send = change(draft);
        if (!send) return true;
        const {
          order: result,
          isConfirmed,
          isChangedElsewhere = false,
        } = await (setting
          ? setUntilKnown(draft, send, waitForAnswer, setting(draft))
          : sendUntilKnown(draft, send, waitForAnswer));
        if (result === null) {
          if (!isConfirmed) {
            if (before) dropDraft(draft);
            else {
              setFirstItemIsUnknown(true);
              reportError(FIRST_ITEM_NOT_CONFIRMED_MESSAGE);
            }
            return false;
          }
          draft.order = null;
          if (before) {
            removeFromParkedList(before.id);
            clearWarningsOf(before);
          }
          if (draftRef.current === draft) {
            clearDraft(true);
            setMessage('Empty order discarded.');
          }
          return true;
        }
        showOrder(draft, result);
        if (result.status !== OrderStatus.PARKED) {
          setErrorMessage(alreadyPaidMessage(result));
          return false;
        }
        if (!isConfirmed) reportNotConfirmed(result, isChangedElsewhere);
        return isConfirmed;
      } catch (error) {
        if (before && gotNoAnswer(error)) reportNotConfirmed(before, false);
        else await showWhyRefused(draft, error, reportError);
        return false;
      }
    };
    const result = changesRef.current.then(run);
    changesRef.current = result;
    return result;
  };

  /** Park and Charge wait for these, because they change the amount due. */
  const queueLineChange = async (
    ...change: Parameters<typeof queueChange>
  ): Promise<boolean> => {
    setUnsavedLines((count) => count + 1);
    try {
      return await queueChange(...change);
    } finally {
      setUnsavedLines((count) => count - 1);
    }
  };

  const addVariant = (productVariantId: string) => {
    const input = { productVariantId, requestId: globalThis.crypto.randomUUID() };
    void queueLineChange(({ clientId, order: current }) => {
      if (current) return () => addOrderLine(clientId, input);
      const firstItem = {
        ...input,
        clientGeneratedId: clientId,
        deviceId: deviceIdRef.current!,
        customerName: customerNameRef.current.trim() || null,
        serviceType: serviceTypeRef.current,
      };
      return () => createOrder(firstItem);
    });
  };

  /** The name and the order type do not change the amount due. */
  const saveDetail = (
    detail: OrderDetail,
    value: string,
    change: Parameters<typeof queueChange>[0],
  ) => {
    const draft = draftRef.current!;
    const tries = draft.tries[detail];
    let before = '';
    void queueChange(
      (current) =>
        tries.length === 0 && value === (current.order?.[detail] ?? '')
          ? undefined
          : change(current),
      {
        waitForAnswer: false,
        setting: () => {
          before = draft.order?.[detail] ?? '';
          const known = tries.length > 0 ? [...tries] : [before];
          return {
            compare: (stored) =>
              compareValue(stored[detail] ?? '', value, known),
            isRepeat: tries.length > 0,
          };
        },
        reportNotConfirmed: (stored, isChangedElsewhere) => {
          if (!isChangedElsewhere) {
            if (tries.length === 0) tries.push(before);
            tries.push(value);
            setErrorMessage(detailNotConfirmedMessage(stored, detail));
            return;
          }
          tries.length = 0;
          // Left in the field, the refused name would be sent on the next tap.
          if (
            detail === 'customerName' &&
            draftRef.current === draft &&
            customerNameRef.current.trim() === value
          ) {
            setCustomerName(stored.customerName ?? '');
          }
          setErrorMessage(detailChangedElsewhereMessage(stored, detail));
        },
      },
    ).then((isSaved) => {
      if (isSaved) tries.length = 0;
    });
  };

  const saveCustomerName = () => {
    const name = customerName.trim();
    const isKnown = draftRef.current!.tries.customerName.length === 0;
    if (isKnown && name === (order?.customerName ?? '')) return;
    saveDetail('customerName', name, ({ order: current }) =>
      current
        ? () =>
            updateOrder(current.clientGeneratedId, { customerName: name || null })
        : undefined,
    );
  };

  const chooseServiceType = (nextServiceType: ServiceType) => {
    saveDetail('serviceType', nextServiceType, ({ order: current }) => {
      if (!current) {
        setServiceType(nextServiceType);
        return undefined;
      }
      return () =>
        updateOrder(current.clientGeneratedId, { serviceType: nextServiceType });
    });
  };

  const toggleAvailability = async (product: Product) => {
    if (togglingRef.current.has(product.id)) return;
    togglingRef.current.add(product.id);
    setErrorMessage(null);
    try {
      const updated = await updateProductAvailability(
        product.id,
        !product.available,
      );
      setProducts((current) =>
        current.map((candidate) =>
          candidate.id === updated.id ? updated : candidate,
        ),
      );
      setMessage(
        `${product.name} marked ${updated.available ? 'available' : 'sold out'}.`,
      );
    } catch (error) {
      setErrorMessage(
        isRefusal(error)
          ? 'Availability could not be changed. Try again.'
          : `We could not confirm that ${product.name} was changed. Tap it again.`,
      );
    } finally {
      togglingRef.current.delete(product.id);
    }
  };

  const increaseLine = ({ id }: LineItem) => {
    const step = { requestId: globalThis.crypto.randomUUID() };
    void queueLineChange(({ order: current }) =>
      current?.lines.some((line) => line.id === id)
        ? () => incrementOrderLine(current.clientGeneratedId, id, step)
        : undefined,
    );
  };

  const decreaseLine = ({ id }: LineItem) => {
    const step = { requestId: globalThis.crypto.randomUUID() };
    void queueLineChange(({ order: current }) => {
      const line = current?.lines.find((candidate) => candidate.id === id);
      const upsizeNeedsQuantity =
        line && line.quantity > 1 && line.freeUpsizeCount >= line.quantity;
      if (!current || !line || upsizeNeedsQuantity) return undefined;
      return () => decrementOrderLine(current.clientGeneratedId, id, step);
    });
  };

  /** Runs from the "Edit item" window, which stays open when it fails. */
  const changeEditedLine = async (
    mutation: (orderId: string, lineId: string) => Promise<Order | null>,
    edited?: { changes: UpdateOrderLineInput; edit: LineEdit },
  ) => {
    const isRemoval = !edited;
    if (!editedLineId) return;
    const draft = draftRef.current!;
    const lineIsThere = () =>
      draft.order?.lines.some((line) => line.id === editedLineId) ?? false;
    setEditError(null);
    setPendingAction('edit-line');
    const saved = await queueLineChange(
      ({ order: current }) =>
        current
          ? () => mutation(current.clientGeneratedId, editedLineId)
          : undefined,
      {
        ...(edited && {
          setting: (): Setting => ({
            compare: (stored) => {
              const line = stored.lines.find(({ id }) => id === editedLineId);
              return line
                ? compareLine(
                    line,
                    edited.changes,
                    edited.edit.opened,
                    edited.edit.tries,
                  )
                : 'changedElsewhere';
            },
            isRepeat: edited.edit.tries.length > 0,
          }),
        }),
        reportNotConfirmed: (stored, isChangedElsewhere) => {
          if (lineIsThere() && isChangedElsewhere) {
            setEditedLineId(null);
            warnAbout(stored, changedElsewhereMessage(stored));
          } else if (lineIsThere()) {
            edited?.edit.tries.push(edited.changes);
            setEditError(
              isRemoval
                ? REMOVAL_NOT_CONFIRMED_MESSAGE
                : EDIT_NOT_CONFIRMED_MESSAGE,
            );
          } else if (!isRemoval) setErrorMessage(ITEM_GONE_MESSAGE);
        },
        reportError: (text) => {
          if (lineIsThere()) setEditError(text);
          else if (!isRemoval) setErrorMessage(text);
        },
      },
    );
    setPendingAction(null);
    if (saved) setEditedLineId(null);
  };

  const closeEditWindow = () => {
    const isUnconfirmed =
      (lineEditRef.current?.tries.length ?? 0) > 0 ||
      editError === REMOVAL_NOT_CONFIRMED_MESSAGE;
    // The change can still arrive, and a discount changes the amount due.
    if (order && isUnconfirmed) warnAbout(order, notConfirmedMessage(order));
    setEditedLineId(null);
  };

  const saveEditedLine = (chosen: LineChoices) => {
    const edit = lineEditRef.current!;
    const changes = changedChoices(chosen, edit.opened, edit.tries);
    if (Object.keys(changes).length === 0) return closeEditWindow();
    void changeEditedLine(
      (orderId, lineId) => updateOrderLine(orderId, lineId, changes),
      { changes, edit },
    );
  };

  /** The next order has its own ID, so another tap would add the item again. */
  const warnAboutFirstItem = (clientId: string) =>
    setOrderWarnings((current) => [
      ...current,
      { clientId, text: DISCARDED_NOT_CONFIRMED_MESSAGE, order: null, isSettled: false },
    ]);

  const parkCurrentOrder = async () => {
    setDestination({ part: 'products' });
    if (!order) {
      const { clientId } = draftRef.current!;
      clearDraft(false);
      if (!firstItemIsUnknown) {
        setMessage('Empty order discarded.');
        return;
      }
      setErrorMessage(null);
      warnAboutFirstItem(clientId);
      try {
        setParkedOrders(await listParkedOrders());
      } catch {
        setErrorMessage('The parked list could not be refreshed.');
      }
      return;
    }
    if (paymentIsUnknownRef.current) warnMaybePaid(order, dayOpenedAt);
    clearDraft(false);
    setMessage(`Order #${order.dayOrderNumber} parked.`);
    try {
      // The customer name may still be saving.
      await changesRef.current;
      setParkedOrders(await listParkedOrders());
    } catch {
      setErrorMessage('The order was parked, but the parked list could not be refreshed.');
    }
  };

  // The list can be out of date: another till may have paid or changed the
  // order since it loaded, so always open the server's current copy.
  const resumeOrder = async (parkedOrder: Order) => {
    if (isBusy) return;
    if (dayIsClosed) {
      const id = parkedOrder.clientGeneratedId;
      if (maybePaidOrders.some((unsure) => unsure.clientGeneratedId === id)) {
        setErrorMessage(maybePaidMessage(parkedOrder));
      } else {
        setErrorMessage(
          isMaybePaid(id)
            ? DAY_CLOSED_MESSAGE
            : dayClosedWithOrderMessage(parkedOrder),
        );
      }
      return;
    }
    const label = `Order #${parkedOrder.dayOrderNumber}`;
    setPendingAction('resume-order');
    setErrorMessage(null);
    setMessage(null);
    try {
      const current = await getOrder(parkedOrder.clientGeneratedId);
      clearMaybePaid(current.clientGeneratedId);
      if (current.status !== OrderStatus.PARKED) {
        removeFromParkedList(parkedOrder.id);
        clearWarningsOf(current);
        setErrorMessage(alreadyPaidMessage(current));
        return;
      }
      completionIdRef.current = null;
      paymentIsUnknownRef.current = false;
      const { clientId: previousId } = draftRef.current!;
      if (firstItemIsUnknown && previousId !== current.clientGeneratedId) {
        warnAboutFirstItem(previousId);
      }
      setFirstItemIsUnknown(false);
      draftRef.current = newDraft(current.clientGeneratedId, current);
      // The item that this order was discarded with is on the screen now.
      setOrderWarnings((warnings) =>
        warnings.filter(
          ({ clientId, order: warned }) =>
            warned !== null || clientId !== current.clientGeneratedId,
        ),
      );
      setOrder(current);
      setCustomerName(current.customerName ?? '');
      setServiceType(current.serviceType);
      setOpenWindow(null);
      setDestination({ part: 'order' });
      setMessage(`${label} resumed.`);
    } catch (error) {
      if (isNotFound(error)) {
        removeFromParkedList(parkedOrder.id);
        clearWarningsOf(parkedOrder);
        setErrorMessage(discardedMessage(parkedOrder));
      } else {
        setErrorMessage(
          `${label} could not be opened. Check the connection and try again.`,
        );
      }
    } finally {
      setPendingAction(null);
    }
  };

  const finishRemoval = (removed: Order, outcome: RemoveOrderOutcome) => {
    if (outcome !== 'unknown') removeFromParkedList(removed.id);
    if (outcome === 'removed') clearWarningsOf(removed);
    void listParkedOrders()
      .then(setParkedOrders)
      .catch(() => undefined);
  };

  const { start: startChargeGuard, isTooSoon: isTooSoonToCharge } = useTapGuard();

  // Both do nothing without their target: once another device has closed the
  // day, the end of an order takes the products and the order off the screen.
  /** A phone has the order below all products. */
  const goToOrder = () => {
    const heading = orderHeadingRef.current;
    if (!heading) return;
    heading.focus({ preventScroll: true });
    scrollUnderHeader(heading.closest('aside') ?? heading);
  };
  const showOrderFromProducts = () => {
    startChargeGuard();
    productsPlaceRef.current = window.scrollY;
    goToOrder();
  };
  const backToProducts = () => {
    const products = productsRef.current;
    if (!products) return;
    products.focus({ preventScroll: true });
    window.scrollTo({ top: productsPlaceRef.current });
    productsPlaceRef.current = 0;
  };
  // After a window has closed and given back the focus.
  useEffect(() => {
    // Charge can be where Resume or "Take payment" was, on any screen.
    if (destination?.part === 'order') startChargeGuard();
    if (!destination || !isPhone) return;
    productsPlaceRef.current = 0;
    if (destination.part === 'order') goToOrder();
    else backToProducts();
  }, [destination]);

  const { resumeOrderId, isFromCloseDay } =
    (location.state as TakeOrderNavigation | null) ?? {};
  useEffect(() => {
    if (!hasLoaded || !resumeOrderId) return;
    if (isFromCloseDay) setCloseDayOrderId(resumeOrderId);
    // Once: a reload or Back must not open the order again.
    navigate(location.pathname, { replace: true });
    const asked = parkedOrders.find(
      ({ clientGeneratedId }) => clientGeneratedId === resumeOrderId,
    );
    if (asked) void resumeOrder(asked);
    else setErrorMessage(NOT_PARKED_MESSAGE);
  }, [hasLoaded, resumeOrderId]);

  /** From the warning. The order can be of another day, or not on the screen. */
  const checkAgain = async (unsure: Order) => {
    const id = unsure.clientGeneratedId;
    const label = maybePaidLabel(unsure);
    const showResult = (text: string) =>
      setCheckResults((results) => [
        ...results.filter((result) => result.id !== id),
        { id, label, text },
      ]);
    // It can be paid later on another device, so the text says when it was true.
    const notPaid = () =>
      `${label} is not paid. Checked at ${formatTime(new Date().toISOString())}.`;
    setMessage(null);
    if (id === order?.clientGeneratedId) {
      const payment = await checkPayment(unsure);
      if (payment === 'unpaid') showResult(notPaid());
      if (payment === 'unknown') setMessage(STILL_NO_ANSWER_MESSAGE);
      return;
    }
    setCheckedAgainId(id);
    try {
      const current = await getOrder(id);
      if (!isCurrentWarning(unsure)) return;
      clearMaybePaid(id);
      if (current.status === OrderStatus.PARKED) {
        showResult(notPaid());
      } else {
        removeFromParkedList(current.id);
        clearWarningsOf(current);
        showResult(`${label} was paid.`);
      }
    } catch (error) {
      if (!isCurrentWarning(unsure)) return;
      if (isNotFound(error)) {
        removeFromParkedList(unsure.id);
        clearWarningsOf(unsure);
        showResult(discardedMessage(unsure));
      } else {
        setMessage(STILL_NO_ANSWER_MESSAGE);
      }
    } finally {
      setCheckedAgainId(null);
    }
  };

  /** Shows the stored order when the server refused a second payment. */
  const showIfAlreadyPaid = async (
    clientId: string,
  ): Promise<'paid' | 'unpaid' | 'unknown'> => {
    try {
      const current = await getOrder(clientId);
      clearMaybePaid(clientId);
      if (current.status === OrderStatus.PARKED) return 'unpaid';
      setOrder(current);
      removeFromParkedList(current.id);
      clearWarningsOf(current);
      setOpenWindow(null);
      setErrorMessage(alreadyPaidMessage(current));
      return 'paid';
    } catch {
      return 'unknown';
    }
  };

  const completeCurrentOrder = async (input: CompleteOrderInput) => {
    if (
      !order ||
      order.lines.length === 0 ||
      completionInFlightRef.current
    ) {
      return;
    }
    completionInFlightRef.current = true;
    setPendingAction('complete-order');
    setSendingOn(dayOpenedAt);
    setSettlementError(null);
    removeCheckResult(order.clientGeneratedId);
    try {
      await changesRef.current;
      completionIdRef.current ??= newClientGeneratedId();
      const completed = await completeOrder(order.clientGeneratedId, {
        ...input,
        completionId: completionIdRef.current,
      });
      paymentIsUnknownRef.current = false;
      removeFromParkedList(completed.id);
      clearWarningsOf(completed);
      setOrder(completed);
      setCustomerName(completed.customerName ?? '');
      setServiceType(completed.serviceType);
      setOpenWindow('completed');
      setMessage(`Order #${completed.dayOrderNumber} completed.`);
    } catch (error) {
      if (gotNoReply(error)) {
        paymentIsUnknownRef.current = true;
        // Now, because the cashier can leave the page from this window.
        warnMaybePaid(order, dayOpenedAt);
        setSettlementError(PAYMENT_NO_REPLY_MESSAGE);
        return;
      }
      if (
        error instanceof OrderCaptureApiError &&
        error.reason === DAY_TOTAL_TOO_LARGE
      ) {
        // The server looks at this last, so the order is not paid.
        paymentIsUnknownRef.current = false;
        clearMaybePaid(order.clientGeneratedId);
      } else if (error instanceof OrderCaptureApiError && error.status === 409) {
        const stored = await showIfAlreadyPaid(order.clientGeneratedId);
        paymentIsUnknownRef.current = stored === 'unknown';
        if (stored === 'unknown') warnMaybePaid(order, dayOpenedAt);
        if (stored === 'paid') return;
      }
      setSettlementError(orderErrorMessage(error));
    } finally {
      completionInFlightRef.current = false;
      setSendingOn(null);
      setPendingAction(null);
    }
  };

  const closeChargeWindow = async () => {
    if (!order || !paymentIsUnknownRef.current) {
      setSettlementError(null);
      setOpenWindow(null);
      return;
    }
    if ((await checkPayment(order)) !== 'paid') setOpenWindow(null);
  };

  /** Leaving from the void window, without Cancel. */
  const orderToVoidRef = useRef<Order | null>(null);
  orderToVoidRef.current = openWindow === 'void' ? order : null;
  useEffect(
    () => () => {
      const left = orderToVoidRef.current;
      if (left && isVoidUnanswered(left.clientGeneratedId)) remindOfVoid(left);
    },
    [],
  );

  const showParked = (isFromBar: boolean) => {
    setErrorMessage(null);
    setParkedOpenedFromBar(isFromBar);
    setOpenWindow('parked');
  };

  const startNewOrder = () => {
    clearDraft(false);
    setDestination({ part: 'products' });
    setErrorMessage(null);
    setMessage('New walk-in order ready.');
  };

  // The charge window has its own message about its order.
  const shownWarnings = maybePaidOrders.filter(
    ({ clientGeneratedId }) =>
      openWindow !== 'charge' || clientGeneratedId !== order?.clientGeneratedId,
  );
  const paymentWarnings = shownWarnings.map((unsure) => {
    const id = unsure.clientGeneratedId;
    const isChecking =
      checkedAgainId === id ||
      (pendingAction === 'check-payment' && order?.clientGeneratedId === id);
    const action = isChecking ? 'Checking…' : 'Check again';
    return (
      <div className="take-order-error" key={id}>
        <p role="alert">{maybePaidMessage(unsure)}</p>
        <div className="take-order-error-actions">
          <Button
            aria-label={`${action}: ${maybePaidLabel(unsure)}`}
            busy={isChecking || isBusy || checkedAgainId !== null}
            onClick={() => void checkAgain(unsure)}
          >
            {action}
          </Button>
          <Button
            aria-label={`Dismiss: ${maybePaidLabel(unsure)}`}
            onClick={() => dismissMaybePaid(id)}
          >
            Dismiss
          </Button>
        </div>
      </div>
    );
  });
  // Order History can have got the answer by now. The windows say it themselves.
  const openVoidReminders = businessDay
    ? voidReminders
        .filter((unsure) => isVoidUnanswered(unsure.clientGeneratedId))
        .map((unsure) => ({
          clientGeneratedId: unsure.clientGeneratedId,
          isOfOpenDay: isOfDay(unsure, dateOf(unsure), businessDay),
          text: mayBeVoidMessage(unsure, dateOf(unsure), businessDay),
        }))
    : [];
  const voidNotices = openVoidReminders
    .filter(
      ({ clientGeneratedId }) =>
        (openWindow !== 'completed' && openWindow !== 'void') ||
        clientGeneratedId !== order?.clientGeneratedId,
    )
    .map(({ clientGeneratedId, isOfOpenDay, text }) => (
      <div className="take-order-error" key={clientGeneratedId}>
        <p role="alert">{isOfOpenDay ? `${text} Then tap Dismiss.` : text}</p>
        <Button onClick={() => dismissVoidReminder(clientGeneratedId)}>
          Dismiss
        </Button>
      </div>
    ));
  const checkNotices = (
    <div className="take-order-results" aria-live="polite">
      {checkResults.map(({ id, label, text }) => (
        <div className="take-order-error is-result" key={id}>
          <p>{text}</p>
          <Button aria-label={`Dismiss: ${label}`} onClick={() => removeCheckResult(id)}>
            Dismiss
          </Button>
        </div>
      ))}
    </div>
  );
  const leftPaymentNotice = leftPayment && businessDay && (
    <div className="take-order-error">
      <p role="alert">
        {businessDay.isOpen && leftPayment.openedAt === businessDay.openedAt
          ? LEFT_PAYMENT_MESSAGE
          : businessDay.reopening
            ? OTHER_DAY_PAYMENT_MESSAGE
            : EARLIER_DAY_PAYMENT_MESSAGE}
      </p>
      <Button onClick={dismissLeftPayment}>Dismiss</Button>
    </div>
  );
  const stateNotices = (
    <>
      {leftPaymentNotice}
      {paymentWarnings}
      {voidNotices}
      {checkNotices}
      {message && (
        <p className="take-order-message" role="status">
          {message}
        </p>
      )}
    </>
  );

  /** Changes when a box over the products comes, goes or says something else. */
  const boxesKey = JSON.stringify([
    editedLineId === null && unanswered && unanswered.isRetrying,
    left !== null,
    editedLineId === null && orderWarnings.map(({ clientId, text }) => [clientId, text]),
    openWindow !== 'parked' && errorMessage,
  ]);
  const { start: startBoxesGuard, isTooSoon: isTooSoonForBoxes } = useTapGuard();
  useLayoutEffect(startBoxesGuard, [startBoxesGuard, boxesKey]);
  /** A box can come under a finger that taps a size, and nobody has read it yet. */
  const onceRead = (act: () => void) => (event: MouseEvent) => {
    if (!isTooSoonForBoxes(event.nativeEvent)) act();
  };

  if (businessDayLoadError && !isInUse) {
    return (
      <TakeOrderState heading="Business day could not be checked" warnings={stateNotices}>
        <p>Check the connection before starting an order.</p>
        <Button kind="primary" onClick={retryBusinessDay}>Try again</Button>
      </TakeOrderState>
    );
  }

  if (businessDay === null || (isLoading && !isInUse)) {
    return (
      <TakeOrderState heading="Loading Take Order" aria-live="polite" warnings={stateNotices}>
        <p>Checking the business day, catalog, and parked orders.</p>
      </TakeOrderState>
    );
  }

  if (dayIsClosed && !isInUse) {
    return (
      <TakeOrderState heading="No business day is open" isWarning warnings={stateNotices}>
        <p>
          An order cannot be started until today’s business day is open.
        </p>
        <Link className={buttonClass('primary')} to="/pos/open">
          Open business day
        </Link>
      </TakeOrderState>
    );
  }

  if (loadError && !isInUse) {
    return (
      <TakeOrderState heading="Take Order could not be loaded" warnings={stateNotices}>
        <p>Check the connection, then reload the catalog and parked orders.</p>
        <Button kind="primary" onClick={() => void loadWorkspace()}>Try again</Button>
      </TakeOrderState>
    );
  }

  const editedLine = order?.lines.find((line) => line.id === editedLineId);
  const isAddingFirst =
    unsavedLines > 0 && unanswered === null && !order?.lines.length;
  const otherParkedOrders = parkedOrders.filter(
    (parkedOrder) => parkedOrder.id !== order?.id,
  );

  return (
    <main
      id="staff-main"
      className="take-order-page"
      // As much room at the end of the list, so the last product can clear them.
      style={{ '--messages-height': `${messagesHeight}px` } as CSSProperties}
    >
      <ProductList
        sectionRef={productsRef}
        onMessagesHeight={setMessagesHeight}
        categories={categories}
        products={products}
        canAdd={
          !dayIsClosed &&
          unanswered === null &&
          order?.status !== OrderStatus.COMPLETED &&
          pendingAction !== 'check-payment'
        }
        onAdd={addVariant}
        onToggleAvailability={(product) => void toggleAvailability(product)}
        notices={
          <>
            {dayIsClosed && (
              <div className="take-order-error">
                <p role="status">
                  {order?.status === OrderStatus.PARKED &&
                  !paymentIsUnknownRef.current
                    ? dayClosedWithOrderMessage(order)
                    : DAY_CLOSED_MESSAGE}
                </p>
              </div>
            )}
            {leftPaymentNotice}
            {paymentWarnings}
            {voidNotices}
            {checkNotices}
          </>
        }
        messages={
          <>
            <div aria-live="polite" aria-atomic="true">
              {message && <p className="take-order-message">{message}</p>}
            </div>
            {unanswered && !editedLine && (
              <div className="take-order-error">
                {unanswered.isRetrying ? (
                  <p>Trying again…</p>
                ) : (
                  <p role="alert">{NO_CONNECTION_MESSAGE}</p>
                )}
                <Button busy={unanswered.isRetrying} onClick={onceRead(retryChange)}>
                  Try again
                </Button>
              </div>
            )}
            {left && (
              <div className="take-order-error">
                <p role="alert">
                  {left.openedAt === orderMarkOf(businessDay)
                    ? LEFT_UNCONFIRMED_MESSAGE
                    : LEFT_BEFORE_CLOSE_MESSAGE}
                </p>
                <Button onClick={onceRead(dismissLeft)}>Dismiss</Button>
              </div>
            )}
            {!editedLine &&
              orderWarnings.map(({ clientId, text }) => (
                <div className="take-order-error" key={clientId}>
                  <p role="alert">{text}</p>
                  <Button onClick={onceRead(() => dismissWarning(clientId))}>
                    Dismiss
                  </Button>
                </div>
              ))}
            {errorMessage && openWindow !== 'parked' && (
              <div className="take-order-error">
                <p role="alert">{errorMessage}</p>
                <Button onClick={onceRead(() => setErrorMessage(null))}>
                  Dismiss
                </Button>
              </div>
            )}
          </>
        }
      />

      {isPhone && (
        <OrderBar
          order={order}
          isVoid={voidRecord !== null}
          parkedCount={otherParkedOrders.length}
          actionsRef={orderActionsRef}
          isAdding={isAddingFirst}
          isSaving={unsavedLines > 0 && unanswered === null}
          onShowOrder={showOrderFromProducts}
          onShowParked={() => showParked(true)}
          onFocusLost={() =>
            orderHeadingRef.current?.focus({ preventScroll: true })
          }
        />
      )}

      <OrderPanel
        order={order}
        isVoid={voidRecord !== null}
        changesAreBlocked={
          dayIsClosed ||
          unanswered !== null ||
          pendingAction === 'check-payment'
        }
        busy={isBusy}
        isAdding={isAddingFirst}
        isSaving={unsavedLines > 0 && unanswered === null}
        headingRef={orderHeadingRef}
        actionsRef={orderActionsRef}
        customerName={customerName}
        serviceType={serviceType}
        parkedCount={otherParkedOrders.length}
        onCustomerNameChange={setCustomerName}
        onCustomerNameSave={saveCustomerName}
        onServiceTypeChange={chooseServiceType}
        onDecrease={decreaseLine}
        onIncrease={increaseLine}
        onEdit={(line) => {
          setEditError(null);
          lineEditRef.current = { opened: choicesOf(line), tries: [] };
          setEditedLineId(line.id);
        }}
        onShowParked={() => showParked(false)}
        onPark={() => void parkCurrentOrder()}
        onCharge={(event) => {
          if (isTooSoonToCharge(event.nativeEvent)) return;
          // This window hides the warning on the page, so it must say it too.
          setSettlementError(
            paymentIsUnknownRef.current ? PAYMENT_NO_REPLY_MESSAGE : null,
          );
          setOpenWindow('charge');
        }}
        onReview={() => {
          setSettlementError(null);
          setOpenWindow('completed');
        }}
        onStartNew={startNewOrder}
        onBackToProducts={isPhone ? backToProducts : undefined}
      />

      {editedLine && (
        <EditItemDialog
          key={editedLine.id}
          line={editedLine}
          busy={pendingAction === 'edit-line'}
          error={unanswered ? NO_CONNECTION_MESSAGE : editError}
          onTryAgain={unanswered ? retryChange : undefined}
          isRetrying={unanswered?.isRetrying ?? false}
          fallbackFocusRef={orderHeadingRef}
          onClose={closeEditWindow}
          onSave={saveEditedLine}
          onRemove={() => void changeEditedLine(removeOrderLine)}
        />
      )}

      {openWindow === 'parked' && (
        <ParkedOrdersDialog
          orders={otherParkedOrders}
          orderIsOpen={order !== null}
          busy={isBusy}
          error={errorMessage}
          fallbackFocusRef={parkedOpenedFromBar ? productsRef : orderHeadingRef}
          onClose={() => {
            setErrorMessage(null);
            setOpenWindow(null);
          }}
          onResume={(parkedOrder) => void resumeOrder(parkedOrder)}
          onRemoveFinish={finishRemoval}
        />
      )}

      {openWindow === 'charge' && order && (
        <ChargeSheet
          order={order}
          fallbackFocusRef={orderHeadingRef}
          isSaving={pendingAction === 'complete-order'}
          isChecking={pendingAction === 'check-payment'}
          serverError={settlementError}
          onInputChange={() => {
            // Other amounts do not tell whether the first payment was saved.
            if (!paymentIsUnknownRef.current) setSettlementError(null);
          }}
          onClose={() => void closeChargeWindow()}
          onComplete={completeCurrentOrder}
        />
      )}

      {openWindow === 'completed' && order && (
        <CompletedOrderDialog
          order={order}
          fallbackFocusRef={orderHeadingRef}
          voidRecord={voidRecord}
          voidNotice={
            openVoidReminders.find(
              (one) => one.clientGeneratedId === order.clientGeneratedId,
            )?.text ?? null
          }
          isFromCloseDay={order.clientGeneratedId === closeDayOrderId}
          onClose={() => setOpenWindow(null)}
          onStartNewOrder={startNewOrder}
          onVoid={() => setOpenWindow('void')}
        />
      )}

      {openWindow === 'void' && order && !voidRecord && (
        <VoidOrderDialog
          order={order}
          fallbackFocusRef={orderHeadingRef}
          onClose={(notice) => {
            if (notice) remindOfVoid(order);
            setOpenWindow('completed');
          }}
          orderDate={businessDay.businessDate ?? ''}
          whereToCheck="Open Order History and check it."
          onVoided={(correction, voidedMessage) => {
            setVoidRecord(correction);
            setMessage(voidedMessage);
            setOpenWindow('completed');
          }}
        />
      )}
    </main>
  );
}
