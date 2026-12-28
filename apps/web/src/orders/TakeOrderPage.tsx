import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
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
import { useStaffWorkspaceBusinessDay } from '../staff/StaffWorkspace';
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
  voidOrder,
} from './api';
import { plainMessage } from './plain-message';
import {
  ChargeSheet,
  CompletedOrderDialog,
  VoidOrderDialog,
} from './OrderSettlementDialogs';
import { EditItemDialog } from './EditItemDialog';
import { useMaybePaidOrders } from './MaybePaidOrders';
import { OrderPanel } from './OrderPanel';
import { ParkedOrdersDialog } from './ParkedOrdersDialog';
import { ProductList } from './ProductList';
import { Button, buttonClass } from '../ui/Button';
import { formatTime } from '../ui/format';
import './take-order.css';

type OrderWindow = 'charge' | 'completed' | 'void' | 'parked' | null;

function newClientGeneratedId(): string {
  return globalThis.crypto.randomUUID();
}

/** The order in the panel. A queued change keeps the one it was tapped on. */
interface Draft {
  clientId: string;
  order: Order | null;
}

function newDraft(): Draft {
  return { clientId: newClientGeneratedId(), order: null };
}

function orderErrorMessage(error: unknown): string {
  return error instanceof OrderCaptureApiError
    ? plainMessage(error.message)
    : 'The order change could not be saved. Try again.';
}

/** The payment can be stored even when its reply never came. */
function gotNoReply(error: unknown): boolean {
  return (
    !(error instanceof OrderCaptureApiError) ||
    [502, 503, 504].includes(error.status)
  );
}

const PAYMENT_NO_REPLY_MESSAGE =
  'No reply from the shop system. The payment may already be saved. Tap Complete again to check. It will not charge twice.';
const STILL_NO_ANSWER_MESSAGE = 'Still no answer. Try again later.';
const DAY_CLOSED_MESSAGE =
  'The business day has been closed. Open a business day before the next order.';
/** Never for an order that may be paid: entering it again would charge twice. */
const DAY_CLOSED_WITH_ORDER_MESSAGE =
  'The business day has been closed, so this order cannot be changed or paid. Open a business day, then enter it again.';

function discardedMessage(order: Order): string {
  return `Order #${order.dayOrderNumber} was discarded and can no longer be opened.`;
}

function isDiscarded(error: unknown): boolean {
  return error instanceof OrderCaptureApiError && error.status === 404;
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
  } = useStaffWorkspaceBusinessDay();
  const deviceIdRef = useRef<string | null>(null);
  const orderHeadingRef = useRef<HTMLHeadingElement>(null);
  const completionInFlightRef = useRef(false);
  const completionIdRef = useRef<string | null>(null);
  const paymentIsUnknownRef = useRef(false);
  const voidClientGeneratedIdRef = useRef<string | null>(null);
  // Queued changes read these, because they can run before the page renders.
  const draftRef = useRef<Draft | null>(null);
  const customerNameRef = useRef('');
  const serviceTypeRef = useRef(ServiceType.DINE_IN);
  const changesRef = useRef<Promise<unknown>>(Promise.resolve());
  const togglingRef = useRef(new Set<string>());
  /** When the day that this order belongs to was opened. */
  const dayOpenedAtRef = useRef<string | null>(null);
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
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Kept apart from errors, which the next tap clears. */
  const {
    orders: maybePaidOrders,
    warn: warnMaybePaid,
    dismiss: dismissMaybePaid,
    clear: clearMaybePaid,
    isUnknown: isMaybePaid,
    isCurrent: isCurrentWarning,
    labelFor: maybePaidLabel,
    messageFor: maybePaidMessage,
  } = useMaybePaidOrders();
  const [checkResults, setCheckResults] = useState<
    { id: string; label: string; text: string }[]
  >([]);
  const removeCheckResult = (id: string) =>
    setCheckResults((results) => results.filter((result) => result.id !== id));
  const [checkedAgainId, setCheckedAgainId] = useState<string | null>(null);

  if (deviceIdRef.current === null) deviceIdRef.current = getDeviceId();
  draftRef.current ??= newDraft();

  /** Park, Charge and Resume wait until every tap is saved. */
  const isBusy = pendingAction !== null || unsavedLines > 0;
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
    } catch {
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, [businessDay?.isOpen, businessDay?.openedAt]);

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
    voidClientGeneratedIdRef.current = null;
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
      setOpenWindow('completed');
      setMessage(`Order #${current.dayOrderNumber} completed.`);
      return 'paid';
    } catch (error) {
      if (isDiscarded(error)) {
        removeFromParkedList(unsure.id);
        clearMaybePaid(unsure.clientGeneratedId);
        clearDraft(false);
        setErrorMessage(discardedMessage(unsure));
        return 'discarded';
      }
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
    const { openedAt } = businessDay;
    const previous = dayOpenedAtRef.current;
    dayOpenedAtRef.current = openedAt;
    if (previous === null || previous === openedAt) return;
    const current = draftRef.current!.order;
    // Paid, so it still shows the change due. Or started in the new day, before
    // this page knew about it.
    const isKept =
      current !== null &&
      (current.status === OrderStatus.COMPLETED ||
        Date.parse(current.recordedAt) >= Date.parse(openedAt!));
    if (isKept) return;
    const startEmpty = () => {
      clearDraft(false);
      if (current) setMessage('A new business day is open, so this is a new order.');
    };
    if (!current || !paymentIsUnknownRef.current) {
      startEmpty();
      return;
    }
    void checkPayment(current).then((payment) => {
      if (payment !== 'paid') startEmpty();
    });
  }, [businessDay?.isOpen, businessDay?.openedAt, isBusy]);

  const removeFromParkedList = (orderId: string) => {
    setParkedOrders((current) =>
      current.filter((candidate) => candidate.id !== orderId),
    );
  };

  /**
   * Saves changes one at a time, in the order they were tapped, so a fast tap
   * waits its turn instead of being dropped. `change` gets the order as the
   * changes before it left it, and returns undefined when nothing is left to do.
   */
  const queueChange = (
    change: (draft: Draft) => Promise<Order | null> | undefined,
    reportError: (message: string) => void = setErrorMessage,
  ): Promise<boolean> => {
    const draft = draftRef.current!;
    setErrorMessage(null);
    setMessage(null);
    const run = async () => {
      if (draft.order && draft.order.status !== OrderStatus.PARKED) return false;
      const before = draft.order;
      try {
        const saving = change(draft);
        if (!saving) return true;
        const result = await saving;
        draft.order = result;
        // The order may have been parked while its name was saving.
        if (draftRef.current !== draft) return true;
        if (result === null) {
          if (before) {
            removeFromParkedList(before.id);
            clearMaybePaid(before.clientGeneratedId);
          }
          clearDraft(true);
          setMessage('Empty order discarded.');
          return true;
        }
        // Keep a name that is still being typed.
        if (customerNameRef.current.trim() === (before?.customerName ?? '')) {
          setCustomerName(result.customerName ?? '');
        }
        setOrder(result);
        setServiceType(result.serviceType);
        return true;
      } catch (error) {
        reportError(orderErrorMessage(error));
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
    const input = { productVariantId };
    void queueLineChange(({ clientId, order: current }) =>
      current
        ? addOrderLine(current.clientGeneratedId, input)
        : createOrder({
            ...input,
            clientGeneratedId: clientId,
            deviceId: deviceIdRef.current!,
            customerName: customerNameRef.current.trim() || null,
            serviceType: serviceTypeRef.current,
          }),
    );
  };

  const saveCustomerName = () => {
    const name = customerName.trim();
    if (name === (order?.customerName ?? '')) return;
    void queueChange(({ order: current }) => {
      if (!current || name === (current.customerName ?? '')) return undefined;
      return updateOrder(current.clientGeneratedId, { customerName: name || null });
    });
  };

  const chooseServiceType = (nextServiceType: ServiceType) => {
    void queueChange(({ order: current }) => {
      if (!current) {
        setServiceType(nextServiceType);
        return undefined;
      }
      if (current.serviceType === nextServiceType) return undefined;
      return updateOrder(current.clientGeneratedId, { serviceType: nextServiceType });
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
    void queueLineChange(({ order: current }) =>
      current?.lines.some((line) => line.id === id)
        ? incrementOrderLine(current.clientGeneratedId, id)
        : undefined,
    );
  };

  const decreaseLine = ({ id }: LineItem) => {
    void queueLineChange(({ order: current }) => {
      const line = current?.lines.find((candidate) => candidate.id === id);
      const upsizeNeedsQuantity =
        line && line.quantity > 1 && line.freeUpsizeCount >= line.quantity;
      if (!current || !line || upsizeNeedsQuantity) return undefined;
      return decrementOrderLine(current.clientGeneratedId, id);
    });
  };

  /** Runs from the "Edit item" window, which stays open when it fails. */
  const changeEditedLine = async (
    mutation: (orderId: string, lineId: string) => Promise<Order | null>,
  ) => {
    if (!editedLineId) return;
    setEditError(null);
    setPendingAction('edit-line');
    const saved = await queueLineChange(
      ({ order: current }) =>
        current ? mutation(current.clientGeneratedId, editedLineId) : undefined,
      setEditError,
    );
    setPendingAction(null);
    if (saved) setEditedLineId(null);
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
      const id = parkedOrder.clientGeneratedId;
      if (maybePaidOrders.some((unsure) => unsure.clientGeneratedId === id)) {
        setErrorMessage(maybePaidMessage(parkedOrder));
      } else {
        setErrorMessage(
          isMaybePaid(id) ? DAY_CLOSED_MESSAGE : DAY_CLOSED_WITH_ORDER_MESSAGE,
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
      if (isDiscarded(error)) {
        removeFromParkedList(parkedOrder.id);
        clearMaybePaid(parkedOrder.clientGeneratedId);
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
        showResult(`${label} was paid.`);
      }
    } catch (error) {
      if (!isCurrentWarning(unsure)) return;
      if (isDiscarded(error)) {
        removeFromParkedList(unsure.id);
        clearMaybePaid(id);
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
    removeCheckResult(order.clientGeneratedId);
    try {
      await changesRef.current;
      completionIdRef.current ??= newClientGeneratedId();
      const completed = await completeOrder(order.clientGeneratedId, {
        ...input,
        completionId: completionIdRef.current,
      });
      paymentIsUnknownRef.current = false;
      clearMaybePaid(completed.clientGeneratedId);
      removeFromParkedList(completed.id);
      setOrder(completed);
      setCustomerName(completed.customerName ?? '');
      setServiceType(completed.serviceType);
      setOpenWindow('completed');
      setMessage(`Order #${completed.dayOrderNumber} completed.`);
    } catch (error) {
      if (gotNoReply(error)) {
        paymentIsUnknownRef.current = true;
        // Now, because the cashier can leave the page from this window.
        warnMaybePaid(order);
        setSettlementError(PAYMENT_NO_REPLY_MESSAGE);
        return;
      }
      if (error instanceof OrderCaptureApiError && error.status === 409) {
        const stored = await showIfAlreadyPaid(order.clientGeneratedId);
        paymentIsUnknownRef.current = stored === 'unknown';
        if (stored === 'unknown') warnMaybePaid(order);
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

  const voidCurrentOrder = async (reason: string) => {
    if (!order || pendingAction !== null) return;
    const voidClientGeneratedId =
      voidClientGeneratedIdRef.current ?? newClientGeneratedId();
    voidClientGeneratedIdRef.current = voidClientGeneratedId;
    setPendingAction('void-order');
    setSettlementError(null);
    try {
      const correction = await voidOrder(order.clientGeneratedId, {
        clientGeneratedId: voidClientGeneratedId,
        deviceId: deviceIdRef.current!,
        voidReason: reason,
      });
      setVoidRecord(correction);
      setOpenWindow('completed');
      setMessage(
        `Order #${order.dayOrderNumber} marked void. Enter a new order for any correction.`,
      );
    } catch (error) {
      setSettlementError(orderErrorMessage(error));
    } finally {
      setPendingAction(null);
    }
  };

  const startNewOrder = () => {
    clearDraft(false);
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
  const stateNotices = (
    <>
      {paymentWarnings}
      {checkNotices}
      {message && (
        <p className="take-order-message" role="status">
          {message}
        </p>
      )}
    </>
  );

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
                    ? DAY_CLOSED_WITH_ORDER_MESSAGE
                    : DAY_CLOSED_MESSAGE}
                </p>
              </div>
            )}
            {paymentWarnings}
            {checkNotices}
          </>
        }
        messages={
          <div className="take-order-messages">
            <div aria-live="polite" aria-atomic="true">
              {message && <p className="take-order-message">{message}</p>}
            </div>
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
        dayIsClosed={dayIsClosed}
        isChecking={pendingAction === 'check-payment'}
        busy={isBusy}
        isAdding={unsavedLines > 0 && !order?.lines.length}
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
      />

      {editedLine && (
        <EditItemDialog
          key={editedLine.id}
          line={editedLine}
          busy={pendingAction === 'edit-line'}
          error={editError}
          fallbackFocusRef={orderHeadingRef}
          onClose={() => setEditedLineId(null)}
          onSave={(changes) =>
            void changeEditedLine((orderId, lineId) =>
              updateOrderLine(orderId, lineId, changes),
            )
          }
          onRemove={() => void changeEditedLine(removeOrderLine)}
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
          onClose={() => setOpenWindow(null)}
          onStartNewOrder={startNewOrder}
          onVoid={() => {
            setSettlementError(null);
            setOpenWindow('void');
          }}
        />
      )}

      {openWindow === 'void' && order && !voidRecord && (
        <VoidOrderDialog
          order={order}
          fallbackFocusRef={orderHeadingRef}
          isSaving={pendingAction === 'void-order'}
          serverError={settlementError}
          onClose={() => {
            setSettlementError(null);
            setOpenWindow('completed');
          }}
          onConfirm={voidCurrentOrder}
        />
      )}
    </main>
  );
}
