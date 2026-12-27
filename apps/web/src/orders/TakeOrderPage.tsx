import {
  useCallback,
  useEffect,
  useRef,
  useState,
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
import {
  ChargeSheet,
  CompletedOrderDialog,
  VoidOrderDialog,
} from './OrderSettlementDialogs';
import { EditItemDialog } from './EditItemDialog';
import { OrderPanel } from './OrderPanel';
import { ParkedOrdersDialog } from './ParkedOrdersDialog';
import { ProductList } from './ProductList';
import { Button, buttonClass } from '../ui/Button';
import './take-order.css';

type OrderWindow = 'charge' | 'completed' | 'void' | 'parked' | null;

function newClientGeneratedId(): string {
  return globalThis.crypto.randomUUID();
}

function orderErrorMessage(error: unknown): string {
  return error instanceof OrderCaptureApiError
    ? error.message
    : 'The order change could not be saved. Try again.';
}

/** Worded to stay true for an order that was paid and then voided. */
function alreadyPaidMessage(order: Order): string {
  return `Order #${order.dayOrderNumber} was already charged. Do not collect payment for it again. Check Order history.`;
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
  const voidClientGeneratedIdRef = useRef<string | null>(null);
  const [clientGeneratedId, setClientGeneratedId] = useState(
    newClientGeneratedId,
  );
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [parkedOrders, setParkedOrders] = useState<Order[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [serviceType, setServiceType] = useState(ServiceType.DINE_IN);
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

  if (deviceIdRef.current === null) deviceIdRef.current = getDeviceId();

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
  }, [businessDay?.isOpen]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const clearDraft = (reuseClientId: boolean) => {
    setOrder(null);
    setCustomerName('');
    setServiceType(ServiceType.DINE_IN);
    setEditedLineId(null);
    setOpenWindow(null);
    setVoidRecord(null);
    setSettlementError(null);
    completionIdRef.current = null;
    voidClientGeneratedIdRef.current = null;
    if (!reuseClientId) setClientGeneratedId(newClientGeneratedId());
  };

  const removeFromParkedList = (orderId: string) => {
    setParkedOrders((current) =>
      current.filter((candidate) => candidate.id !== orderId),
    );
  };

  const runOrderMutation = async (
    key: string,
    mutation: () => Promise<Order | null>,
    reportError: (message: string) => void = setErrorMessage,
  ) => {
    if (pendingAction !== null) return;
    setPendingAction(key);
    setErrorMessage(null);
    setMessage(null);
    try {
      const result = await mutation();
      if (result === null) {
        if (order) removeFromParkedList(order.id);
        clearDraft(true);
        setMessage('Empty order discarded.');
      } else {
        setOrder(result);
        setCustomerName(result.customerName ?? '');
        setServiceType(result.serviceType);
      }
      return result;
    } catch (error) {
      reportError(orderErrorMessage(error));
      return undefined;
    } finally {
      setPendingAction(null);
    }
  };

  const addVariant = async (productVariantId: string) => {
    const input = { productVariantId };
    await runOrderMutation('add-line', () =>
      order
        ? addOrderLine(order.clientGeneratedId, input)
        : createOrder({
            ...input,
            clientGeneratedId,
            deviceId: deviceIdRef.current!,
            customerName: customerName.trim() || null,
            serviceType,
          }),
    );
  };

  const saveCustomerName = async () => {
    const normalized = customerName.trim();
    if (!order || normalized === (order.customerName ?? '')) return;
    await runOrderMutation('order-header', () =>
      updateOrder(order.clientGeneratedId, {
        customerName: normalized || null,
      }),
    );
  };

  const chooseServiceType = async (nextServiceType: ServiceType) => {
    if (nextServiceType === serviceType) return;
    if (!order) {
      setServiceType(nextServiceType);
      return;
    }
    await runOrderMutation('order-header', () =>
      updateOrder(order.clientGeneratedId, { serviceType: nextServiceType }),
    );
  };

  const toggleAvailability = async (product: Product) => {
    if (pendingAction !== null) return;
    setPendingAction(`availability-${product.id}`);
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
      setPendingAction(null);
    }
  };

  const increaseLine = (line: LineItem) => {
    if (!order) return;
    void runOrderMutation(`increment-${line.id}`, () =>
      incrementOrderLine(order.clientGeneratedId, line.id),
    );
  };

  const decreaseLine = (line: LineItem) => {
    if (!order) return;
    void runOrderMutation(`decrement-${line.id}`, () =>
      decrementOrderLine(order.clientGeneratedId, line.id),
    );
  };

  /** Runs from the "Edit item" window, which stays open when it fails. */
  const changeEditedLine = async (
    mutation: (orderId: string, lineId: string) => Promise<Order | null>,
  ) => {
    if (!order || !editedLineId) return;
    setEditError(null);
    const result = await runOrderMutation(
      'edit-line',
      () => mutation(order.clientGeneratedId, editedLineId),
      setEditError,
    );
    if (result !== undefined) setEditedLineId(null);
  };

  const parkCurrentOrder = async () => {
    if (!order) {
      clearDraft(false);
      setMessage('Empty order discarded.');
      return;
    }
    clearDraft(false);
    setMessage(`Order #${order.dayOrderNumber} parked.`);
    try {
      setParkedOrders(await listParkedOrders());
    } catch {
      setErrorMessage('The order was parked, but the parked list could not be refreshed.');
    }
  };

  // The list can be out of date: another till may have paid or changed the
  // order since it loaded, so always open the server's current copy.
  const resumeOrder = async (parkedOrder: Order) => {
    if (pendingAction !== null) return;
    const label = `Order #${parkedOrder.dayOrderNumber}`;
    setPendingAction('resume-order');
    setErrorMessage(null);
    setMessage(null);
    try {
      const current = await getOrder(parkedOrder.clientGeneratedId);
      if (current.status !== OrderStatus.PARKED) {
        removeFromParkedList(parkedOrder.id);
        setErrorMessage(alreadyPaidMessage(current));
        return;
      }
      completionIdRef.current = null;
      setClientGeneratedId(current.clientGeneratedId);
      setOrder(current);
      setCustomerName(current.customerName ?? '');
      setServiceType(current.serviceType);
      setOpenWindow(null);
      setMessage(`${label} resumed.`);
    } catch (error) {
      if (error instanceof OrderCaptureApiError && error.status === 404) {
        removeFromParkedList(parkedOrder.id);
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

  /** Shows the stored order when the server refused a second payment. */
  const showIfAlreadyPaid = async (clientId: string): Promise<boolean> => {
    try {
      const current = await getOrder(clientId);
      if (current.status === OrderStatus.PARKED) return false;
      setOrder(current);
      removeFromParkedList(current.id);
      setOpenWindow(null);
      setErrorMessage(alreadyPaidMessage(current));
      return true;
    } catch {
      return false;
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
      completionIdRef.current ??= newClientGeneratedId();
      const completed = await completeOrder(order.clientGeneratedId, {
        ...input,
        completionId: completionIdRef.current,
      });
      removeFromParkedList(completed.id);
      setOrder(completed);
      setCustomerName(completed.customerName ?? '');
      setServiceType(completed.serviceType);
      setOpenWindow('completed');
      setMessage(`Order #${completed.dayOrderNumber} completed.`);
    } catch (error) {
      const alreadyPaid =
        error instanceof OrderCaptureApiError &&
        error.status === 409 &&
        (await showIfAlreadyPaid(order.clientGeneratedId));
      if (!alreadyPaid) setSettlementError(orderErrorMessage(error));
    } finally {
      completionInFlightRef.current = false;
      setPendingAction(null);
    }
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

  if (businessDayLoadError) {
    return (
      <main id="staff-main" className="take-order-state">
        <div>
          <h1>Business day could not be checked</h1>
          <p>Check the connection before starting an order.</p>
          <Button kind="primary" onClick={retryBusinessDay}>Try again</Button>
        </div>
      </main>
    );
  }

  if (businessDay === null || isLoading) {
    return (
      <main id="staff-main" className="take-order-state" aria-live="polite">
        <div>
          <h1>Loading Take Order</h1>
          <p>Checking the business day, catalog, and parked orders.</p>
        </div>
      </main>
    );
  }

  if (!businessDay.isOpen) {
    return (
      <main id="staff-main" className="take-order-state">
        <div>
          <span className="take-order-state-icon" aria-hidden="true">!</span>
          <h1>No business day is open</h1>
          <p>
            An order cannot be started until today’s business day is open.
          </p>
          <Link className={buttonClass('primary')} to="/pos/open">
            Open business day
          </Link>
        </div>
      </main>
    );
  }

  if (loadError) {
    return (
      <main id="staff-main" className="take-order-state">
        <div>
          <h1>Take Order could not be loaded</h1>
          <p>Check the connection, then reload the catalog and parked orders.</p>
          <Button kind="primary" onClick={() => void loadWorkspace()}>Try again</Button>
        </div>
      </main>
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
        busy={pendingAction !== null}
        canAdd={order?.status !== OrderStatus.COMPLETED}
        onAdd={(variantId) => void addVariant(variantId)}
        onToggleAvailability={(product) => void toggleAvailability(product)}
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
        busy={pendingAction !== null}
        headingRef={orderHeadingRef}
        customerName={customerName}
        serviceType={serviceType}
        parkedCount={otherParkedOrders.length}
        onCustomerNameChange={setCustomerName}
        onCustomerNameSave={() => void saveCustomerName()}
        onServiceTypeChange={(next) => void chooseServiceType(next)}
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
          busy={pendingAction !== null}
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
          serverError={settlementError}
          onClose={() => {
            setSettlementError(null);
            setOpenWindow(null);
          }}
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
