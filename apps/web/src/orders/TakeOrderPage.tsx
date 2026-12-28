import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  OrderStatus,
  ServiceType,
  type CatalogCategorySummary,
  type CompleteOrderInput,
  type LineItem,
  type Order,
  type Product,
} from '@coffee-shop/shared';
import { getDeviceId } from '../auth/device';
import {
  listCategories,
  listProducts,
  updateProductAvailability,
} from '../catalog/api';
import { StaffPageTitle } from '../staff/StaffPageTitle';
import {
  dayKeyOf,
  useStaffWorkspaceBusinessDay,
} from '../staff/StaffWorkspace';
import {
  addOrderLine,
  completeOrder,
  createOrder,
  decrementOrderLine,
  incrementOrderLine,
  getOrder,
  listParkedOrders,
  OrderCaptureApiError,
  removeOrderLine,
  updateOrder,
  updateOrderLine,
} from './api';
import { ChargeSheet, CompletedOrderDialog } from './OrderSettlementDialogs';
import { VoidOrderDialog } from './VoidOrderDialog';
import { EditItemDialog } from './EditItemDialog';
import { OrderPanel } from './OrderPanel';
import { lineSummary } from './orderText';
import { ParkedOrdersDialog } from './ParkedOrdersDialog';
import type { RemoveOrderOutcome } from './RemoveOrderDialog';
import { ProductList } from './ProductList';
import { Button, buttonClass } from '../ui/Button';
import { useLeaveWarning } from '../ui/use-leave-warning';
import './take-order.css';

/** Close Day sends staff here to take payment for one of its unpaid orders. */
export interface TakeOrderNavigation {
  resumeOrderId?: string;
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
}

function newDraft(): Draft {
  return { clientId: newClientGeneratedId(), order: null };
}

function orderErrorMessage(error: unknown): string {
  return error instanceof OrderCaptureApiError
    ? error.message
    : 'The order change could not be saved. Try again.';
}

/** The change may be stored: the server gave no clear answer. */
function isUnanswered(error: unknown): boolean {
  return !(error instanceof OrderCaptureApiError) || error.status >= 500;
}

function isNotFound(error: unknown): boolean {
  return error instanceof OrderCaptureApiError && error.status === 404;
}

const NO_CONNECTION_MESSAGE =
  'No reply from the shop system. Your last change may not be saved. Tap Try again before you take payment.';
const LEAVE_WARNING =
  'Your last change to this order may not be saved yet. If you leave, open the order again from Parked and check the items before you take payment. Leave this page?';
const EDIT_NOT_CONFIRMED_MESSAGE =
  'We could not confirm that this change was saved. Tap Save line again: it will not be saved twice.';
const REMOVAL_NOT_CONFIRMED_MESSAGE =
  'We could not confirm that this item was removed. Tap Remove again.';
// The server starts an order once, so this second tap cannot add a second item.
const FIRST_ITEM_NOT_CONFIRMED_MESSAGE =
  'We could not confirm that the item was added. Tap it again: it will not be added twice.';
const ITEM_GONE_MESSAGE =
  'This item is no longer in the order, so your change was not saved.';

function notConfirmedMessage({ dayOrderNumber }: Order): string {
  return `We could not confirm your last change to Order #${dayOrderNumber}. Check the items before you take payment.`;
}

function nameNotConfirmedMessage({ dayOrderNumber }: Order): string {
  return `The customer name of Order #${dayOrderNumber} may not be saved. Enter it again.`;
}

function typeNotConfirmedMessage({ dayOrderNumber }: Order): string {
  return `The order type of Order #${dayOrderNumber} may not be saved. Choose it again.`;
}
const NOT_PARKED_MESSAGE =
  'That order is not parked any more. Check Order history: it may already be paid or removed.';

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
const DAY_CLOSED_MESSAGE =
  'The business day has been closed. Open a business day before the next order.';
/** A day closes only without unpaid orders, so another till settled this one. */
function dayClosedWithOrderMessage({ dayOrderNumber }: Order): string {
  return `The business day has been closed. Check order #${dayOrderNumber} in Order History before you enter it again: it may already be paid.`;
}

function otherDayOrderMessage({ dayOrderNumber }: Order): string {
  return `An earlier business day is open again, so this is a new order. Check order #${dayOrderNumber} in Order History before you enter it again: it may already be paid.`;
}

function maybePaidMessage(order: Order): string {
  return `Order #${order.dayOrderNumber} may already be paid, but this could not be checked. Check Order history before you collect payment again.`;
}

/** Worded to stay true for an order that was paid and then voided. */
function alreadyPaidMessage(order: Order): string {
  return `Order #${order.dayOrderNumber} was already charged. Do not collect payment for it again. Check Order history.`;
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
  const completionInFlightRef = useRef(false);
  const completionIdRef = useRef<string | null>(null);
  const paymentIsUnknownRef = useRef(false);
  // Queued changes read these, because they can run before the page renders.
  const draftRef = useRef<Draft | null>(null);
  const customerNameRef = useRef('');
  const serviceTypeRef = useRef(ServiceType.DINE_IN);
  const changesRef = useRef<Promise<unknown>>(Promise.resolve());
  const togglingRef = useRef(new Set<string>());
  /** The open day that the order on the screen was last compared with. */
  const dayKeyRef = useRef<string | null>(null);
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [parkedOrders, setParkedOrders] = useState<Order[]>([]);
  const [order, setOrderState] = useState<Order | null>(null);
  const [customerName, setCustomerNameState] = useState('');
  const [serviceType, setServiceTypeState] = useState(ServiceType.DINE_IN);
  const [unsavedLines, setUnsavedLines] = useState(0);
  const [editedLineId, setEditedLineId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [openWindow, setOpenWindow] = useState<OrderWindow>(null);
  const [voidRecord, setVoidRecord] = useState<Order | null>(null);
  const [handBackCents, setHandBackCents] = useState(0);
  /** Kept until the next order: the order may be void, nobody knows yet. */
  const [voidNotice, setVoidNotice] = useState<string | null>(null);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Stays through the next taps, until staff dismiss it or the order is paid. */
  const [orderWarning, setOrderWarning] = useState<string | null>(null);
  /** A change that nothing answered. The order waits until the server does. */
  const [unanswered, setUnanswered] = useState<{
    retry: () => void;
    isRetrying: boolean;
  } | null>(null);
  /** Orders to warn about. Kept apart from errors, which the next tap clears. */
  const [maybePaidOrders, setMaybePaidOrders] = useState<Order[]>([]);
  useLeaveWarning(unanswered !== null, LEAVE_WARNING);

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
    if (!businessDay?.isOpen) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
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
      setIsLoading(false);
    }
  }, [dayKey]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const clearDraft = (reuseClientId: boolean) => {
    if (!reuseClientId) draftRef.current = newDraft();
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

  const clearMaybePaid = (clientId: string) => {
    setMaybePaidOrders((current) =>
      current.filter((candidate) => candidate.clientGeneratedId !== clientId),
    );
  };
  const warnMaybePaid = (unsure: Order) => {
    clearMaybePaid(unsure.clientGeneratedId);
    setMaybePaidOrders((current) => [...current, unsure]);
  };

  /** Asks if a payment without a reply was saved, and shows the order if so. */
  const checkPayment = async (
    unsure: Order,
  ): Promise<'paid' | 'unpaid' | 'unknown'> => {
    setPendingAction('check-payment');
    try {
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
    } catch {
      warnMaybePaid(unsure);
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
    const previous = dayKeyRef.current;
    dayKeyRef.current = dayKey;
    if (previous === null || previous === dayKey) return;
    const current = draftRef.current!.order;
    // Paid, so it still shows the change due. Or started in the new day, before
    // this page knew about it.
    const isKept =
      current !== null &&
      (current.status === OrderStatus.COMPLETED ||
        (id
          ? current.tradingDayId === id
          : Date.parse(current.recordedAt) >= Date.parse(openedAt!)));
    if (isKept) return;
    const startEmpty = () => {
      clearDraft(false);
      setOrderWarning(current && reopening ? otherDayOrderMessage(current) : null);
      if (current && !reopening) {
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

  /** What they ask staff to check can no longer change. */
  const clearWarningsOf = (settled: Order) => {
    clearMaybePaid(settled.clientGeneratedId);
    const texts = [
      notConfirmedMessage(settled),
      nameNotConfirmedMessage(settled),
      typeNotConfirmedMessage(settled),
    ];
    const clear = (current: string | null) =>
      current !== null && texts.includes(current) ? null : current;
    setOrderWarning(clear);
    setErrorMessage(clear);
  };

  const showOrder = (draft: Draft, next: Order) => {
    const before = draft.order;
    draft.order = next;
    if (next.status !== OrderStatus.PARKED) {
      removeFromParkedList(next.id);
      clearWarningsOf(next);
    }
    // The order may have been parked while its name was saving.
    if (draftRef.current !== draft) return;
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
  ): Promise<{ order: Order | null; isConfirmed: boolean }> => {
    try {
      return { order: await send(), isConfirmed: true };
    } catch (error) {
      if (!isUnanswered(error)) throw error;
    }
    try {
      for (;;) {
        try {
          return { order: await send(), isConfirmed: true };
        } catch (error) {
          if (!isUnanswered(error)) throw error;
        }
        let stored: Order | null | undefined;
        try {
          stored = await getOrder(draft.clientId);
        } catch (error) {
          if (isNotFound(error)) stored = null;
          else if (!isUnanswered(error) || !waitForAnswer) throw error;
        }
        if (stored !== undefined) {
          // A request on its way can still arrive after this read, so only an
          // answer to the change itself is certain.
          try {
            return { order: await send(), isConfirmed: true };
          } catch (error) {
            if (!isUnanswered(error)) throw error;
          }
          return { order: stored, isConfirmed: false };
        }
        await new Promise<void>((retry) =>
          setUnanswered({ retry, isRetrying: false }),
        );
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
        setOrderWarning(notConfirmedMessage(stored)),
    }: {
      reportError?: (message: string) => void;
      /** False for the name and type, which do not change the amount due. */
      waitForAnswer?: boolean;
      reportNotConfirmed?: (stored: Order) => void;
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
        const { order: result, isConfirmed } = await sendUntilKnown(
          draft,
          send,
          waitForAnswer,
        );
        if (result === null) {
          if (!isConfirmed) {
            if (before) dropDraft(draft);
            else reportError(FIRST_ITEM_NOT_CONFIRMED_MESSAGE);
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
        if (!isConfirmed) reportNotConfirmed(result);
        return isConfirmed;
      } catch (error) {
        if (before && isUnanswered(error)) reportNotConfirmed(before);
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

  const saveCustomerName = () => {
    const name = customerName.trim();
    if (name === (order?.customerName ?? '')) return;
    void queueChange(({ order: current }) => {
      if (!current || name === (current.customerName ?? '')) return undefined;
      return () =>
        updateOrder(current.clientGeneratedId, { customerName: name || null });
    }, {
      waitForAnswer: false,
      reportNotConfirmed: (stored) =>
        setErrorMessage(nameNotConfirmedMessage(stored)),
    });
  };

  const chooseServiceType = (nextServiceType: ServiceType) => {
    void queueChange(({ order: current }) => {
      if (!current) {
        setServiceType(nextServiceType);
        return undefined;
      }
      if (current.serviceType === nextServiceType) return undefined;
      return () =>
        updateOrder(current.clientGeneratedId, { serviceType: nextServiceType });
    }, {
      waitForAnswer: false,
      reportNotConfirmed: (stored) =>
        setErrorMessage(typeNotConfirmedMessage(stored)),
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
    } catch {
      setErrorMessage('Availability could not be changed. Try again.');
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
    isRemoval = false,
  ) => {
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
        reportNotConfirmed: () => {
          if (lineIsThere()) {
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
      editError === EDIT_NOT_CONFIRMED_MESSAGE ||
      editError === REMOVAL_NOT_CONFIRMED_MESSAGE;
    // The change can still arrive, and a discount changes the amount due.
    if (order && isUnconfirmed) setOrderWarning(notConfirmedMessage(order));
    setEditedLineId(null);
  };

  const parkCurrentOrder = async () => {
    if (!order) {
      clearDraft(false);
      setMessage('Empty order discarded.');
      return;
    }
    if (paymentIsUnknownRef.current) warnMaybePaid(order);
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
      setErrorMessage(dayClosedWithOrderMessage(parkedOrder));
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
        clearWarningsOf(parkedOrder);
        setErrorMessage(alreadyPaidMessage(current));
        return;
      }
      completionIdRef.current = null;
      paymentIsUnknownRef.current = false;
      draftRef.current = { clientId: current.clientGeneratedId, order: current };
      setOrder(current);
      setCustomerName(current.customerName ?? '');
      setServiceType(current.serviceType);
      setOpenWindow(null);
      setMessage(`${label} resumed.`);
    } catch (error) {
      if (error instanceof OrderCaptureApiError && error.status === 404) {
        removeFromParkedList(parkedOrder.id);
        clearWarningsOf(parkedOrder);
        setErrorMessage(`${label} was discarded and can no longer be opened.`);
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

  const resumeOrderId = (location.state as TakeOrderNavigation | null)
    ?.resumeOrderId;
  useEffect(() => {
    if (!hasLoaded || !resumeOrderId) return;
    // Once: a reload or Back must not open the order again.
    navigate(location.pathname, { replace: true });
    const asked = parkedOrders.find(
      ({ clientGeneratedId }) => clientGeneratedId === resumeOrderId,
    );
    if (asked) void resumeOrder(asked);
    else setErrorMessage(NOT_PARKED_MESSAGE);
  }, [hasLoaded, resumeOrderId]);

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
    setSettlementError(null);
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
        setSettlementError(PAYMENT_NO_REPLY_MESSAGE);
        return;
      }
      if (error instanceof OrderCaptureApiError && error.status === 409) {
        const stored = await showIfAlreadyPaid(order.clientGeneratedId);
        paymentIsUnknownRef.current = stored === 'unknown';
        if (stored === 'paid') return;
      }
      setSettlementError(orderErrorMessage(error));
    } finally {
      completionInFlightRef.current = false;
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

  const startNewOrder = () => {
    clearDraft(false);
    setErrorMessage(voidNotice);
    setVoidNotice(null);
    setMessage('New walk-in order ready.');
  };

  const paymentWarnings = maybePaidOrders.map((unsure) => (
    <div className="take-order-error" key={unsure.clientGeneratedId}>
      <p role="alert">{maybePaidMessage(unsure)}</p>
      <Button onClick={() => clearMaybePaid(unsure.clientGeneratedId)}>Dismiss</Button>
    </div>
  ));

  if (businessDayLoadError && !isInUse) {
    return (
      <TakeOrderState heading="Business day could not be checked" warnings={paymentWarnings}>
        <p>Check the connection before starting an order.</p>
        <Button kind="primary" onClick={retryBusinessDay}>Try again</Button>
      </TakeOrderState>
    );
  }

  if (businessDay === null || (isLoading && !isInUse)) {
    return (
      <TakeOrderState heading="Loading Take Order" aria-live="polite" warnings={paymentWarnings}>
        <p>Checking the business day, catalog, and parked orders.</p>
      </TakeOrderState>
    );
  }

  if (dayIsClosed && !isInUse) {
    return (
      <TakeOrderState heading="No business day is open" isWarning warnings={paymentWarnings}>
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
      <TakeOrderState heading="Take Order could not be loaded" warnings={paymentWarnings}>
        <p>Check the connection, then reload the catalog and parked orders.</p>
        <Button kind="primary" onClick={() => void loadWorkspace()}>Try again</Button>
      </TakeOrderState>
    );
  }

  const editedLine = order?.lines.find((line) => line.id === editedLineId);
  const otherParkedOrders = parkedOrders.filter(
    (parkedOrder) => parkedOrder.id !== order?.id,
  );

  return (
    <main id="staff-main" className="take-order-page">
      <ProductList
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
        messages={
          <div className="take-order-messages">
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
                <Button busy={unanswered.isRetrying} onClick={retryChange}>
                  Try again
                </Button>
              </div>
            )}
            {orderWarning && !editedLine && (
              <div className="take-order-error">
                <p role="alert">{orderWarning}</p>
                <Button onClick={() => setOrderWarning(null)}>Dismiss</Button>
              </div>
            )}
            {paymentWarnings}
            {errorMessage && openWindow !== 'parked' && (
              <div className="take-order-error">
                <p role="alert">{errorMessage}</p>
                <Button onClick={() => setErrorMessage(null)}>Dismiss</Button>
              </div>
            )}
          </div>
        }
      />

      <OrderPanel
        order={order}
        isVoid={voidRecord !== null}
        changesAreBlocked={dayIsClosed || unanswered !== null}
        busy={isBusy}
        isAdding={
          unsavedLines > 0 && unanswered === null && !order?.lines.length
        }
        headingRef={orderHeadingRef}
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
          setEditedLineId(line.id);
        }}
        onShowParked={() => {
          setErrorMessage(null);
          setOpenWindow('parked');
        }}
        onPark={() => void parkCurrentOrder()}
        onCharge={() => {
          setSettlementError(null);
          setOpenWindow('charge');
        }}
        onReview={() => {
          setSettlementError(null);
          setOpenWindow('completed');
        }}
        onStartNew={startNewOrder}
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
          onSave={(changes) =>
            void changeEditedLine((orderId, lineId) =>
              updateOrderLine(orderId, lineId, changes),
            )
          }
          onRemove={() => void changeEditedLine(removeOrderLine, true)}
        />
      )}

      {openWindow === 'parked' && (
        <ParkedOrdersDialog
          orders={otherParkedOrders}
          orderIsOpen={order !== null}
          busy={isBusy}
          error={errorMessage}
          fallbackFocusRef={orderHeadingRef}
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
          voidReason={voidRecord?.voidReason ?? null}
          handBackCents={handBackCents}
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
            setVoidNotice(notice ?? null);
            setOpenWindow('completed');
          }}
          onVoided={(correction, voidedMessage, cashCents) => {
            setVoidRecord(correction);
            setHandBackCents(cashCents);
            setVoidNotice(null);
            setMessage(voidedMessage);
            setOpenWindow('completed');
          }}
        />
      )}
    </main>
  );
}
