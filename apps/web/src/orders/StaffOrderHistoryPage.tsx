import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  LineDiscountKind,
  type BusinessDayList,
  type BusinessDayListItem,
  type OrderHistoryPaymentMethod,
  type OrderHistoryStatus,
  type StaffOrderLedgerOrderWithVoid,
  type StaffOrderLedgerQuery,
  type StaffOrderLedgerWithVoids,
} from '@coffee-shop/shared';
import {
  formatLinePreferences,
  formatOrderHistoryPaymentMethod,
  formatServiceType,
} from '../reporting/orderHistoryFormat';
import { MoneyValue } from '../reporting/MoneyValue';
import { getDeviceId } from '../auth/device';
import { OrderStatusBadge } from '../pages/OrderStatusBadge';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { formatDate, formatDateTime, formatMoney } from '../ui/format';
import {
  getStaffOrderLedger,
  listBusinessDays,
  OrderCaptureApiError,
  settleOrderChange,
  voidOrder,
} from './api';
import {
  CHANGE_RETURNED_LABEL,
  VoidOrderDialog,
} from './OrderSettlementDialogs';
import { VoidRecord } from './VoidRecord';
import '../staff/pos-page.css';
import './staff-order-history.css';

const STATUSES: OrderHistoryStatus[] = ['Completed', 'Parked', 'Void'];
const PAYMENT_METHODS: OrderHistoryPaymentMethod[] = [
  'Cash',
  'Online',
  'Split',
];

interface LedgerFilters {
  status: OrderHistoryStatus | '';
  paymentMethod: OrderHistoryPaymentMethod | '';
  search: string;
}

function filtersFromParams(params: URLSearchParams): LedgerFilters {
  const status = params.get('status');
  const paymentMethod = params.get('payment');
  return {
    status: STATUSES.includes(status as OrderHistoryStatus)
      ? (status as OrderHistoryStatus)
      : '',
    paymentMethod: PAYMENT_METHODS.includes(
      paymentMethod as OrderHistoryPaymentMethod,
    )
      ? (paymentMethod as OrderHistoryPaymentMethod)
      : '',
    search: params.get('search') ?? '',
  };
}

function ledgerQuery(filters: LedgerFilters): StaffOrderLedgerQuery {
  const search = filters.search.trim();
  return {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.paymentMethod
      ? { paymentMethod: filters.paymentMethod }
      : {}),
    ...(search ? { search } : {}),
  };
}

function defaultBusinessDay(days: BusinessDayList): string {
  return days.currentOpenBusinessDayId ?? days.items[0]?.id ?? '';
}

function businessDayLabel(day: BusinessDayListItem): string {
  const status = day.status === 'OPEN' ? 'Open' : 'Closed';
  return `${formatDate(day.businessDate)} (${status})`;
}

function completionLabel(value: string | null): string {
  return value ? formatDateTime(value) : 'Not completed';
}

function discountLabel(kind: LineDiscountKind): string {
  if (kind === LineDiscountKind.SENIOR) return 'Senior discount';
  if (kind === LineDiscountKind.PWD) return 'PWD discount';
  return '';
}

function LinePreferences({
  preferences,
  note,
}: {
  preferences: StaffOrderLedgerOrderWithVoid['lines'][number]['preferences'];
  note: string | null;
}) {
  const label = formatLinePreferences(preferences, note);
  return label ? <small>{label}</small> : null;
}

function StaffPaymentFact({
  cents,
  unavailableLabel,
  annotateNegative = false,
}: {
  cents: number | null;
  unavailableLabel: string;
  annotateNegative?: boolean;
}) {
  if (cents === null) {
    return (
      <MoneyValue
        cents={null}
        unavailableLabel={unavailableLabel}
        unavailableClassName="staff-order-unavailable"
      />
    );
  }

  return (
    <span className="staff-order-fact-value-group">
      <strong className="staff-order-fact-value">
        <MoneyValue cents={cents} />
      </strong>
      {annotateNegative && cents < 0 && (
        <span className="staff-order-recorded-note">Recorded as-is</span>
      )}
    </span>
  );
}

function changeLabel(order: StaffOrderLedgerOrderWithVoid): string {
  if (order.status === 'Void') return CHANGE_RETURNED_LABEL;
  return order.changeSettled ? 'Change given' : 'Change still owed';
}

function PaymentBreakdown({ order }: { order: StaffOrderLedgerOrderWithVoid }) {
  const noteId = `staff-order-payment-note-${order.id}`;
  const contextId = `staff-order-payment-context-${order.id}`;
  const isPaidVoid = order.status === 'Void' && !order.removedUnpaid;
  const describedBy =
    isPaidVoid ? `${contextId} ${noteId}` : noteId;

  return (
    <div
      className="staff-order-payment"
      aria-label={order.paymentMethod === 'Split' ? 'Split payment' : undefined}
    >
      {order.paymentMethod === 'Split' ? (
        <>
          <div>
            <span>Cash</span>
            <strong>{formatMoney(order.cashPortionCents ?? 0)}</strong>
          </div>
          <div>
            <span>Online</span>
            <strong>{formatMoney(order.onlinePortionCents ?? 0)}</strong>
          </div>
        </>
      ) : order.paymentMethod ? (
        <div>
          <span>{order.paymentMethod}</span>
          <strong>
            {formatMoney(
              (order.paymentMethod === 'Cash'
                ? order.cashPortionCents
                : order.onlinePortionCents) ?? order.totalCents,
            )}
          </strong>
        </div>
      ) : (
        <div>
          <span>No recorded payment</span>
        </div>
      )}

      <div
        className="staff-order-payment-facts"
        aria-describedby={describedBy}
      >
        {isPaidVoid && (
          <p className="staff-order-payment-context" id={contextId}>
            Original payment record
          </p>
        )}
        <div className="staff-order-fact-row">
          <span>Cash received</span>
          <StaffPaymentFact
            cents={order.cashReceivedCents}
            unavailableLabel="Cash received not recorded"
          />
        </div>
        <div className="staff-order-fact-row">
          <span>Expected change</span>
          <StaffPaymentFact
            cents={order.expectedChangeCents}
            unavailableLabel="Expected change not available"
            annotateNegative
          />
        </div>
        <p className="staff-order-payment-note" id={noteId}>
          Expected change uses the Cash row only. Online payment and cash tips
          are not included.
        </p>
      </div>
    </div>
  );
}

export function StaffOrderCard({
  order,
  isSettling = false,
  onSettleChange,
  onVoid,
}: {
  order: StaffOrderLedgerOrderWithVoid;
  isSettling?: boolean;
  onSettleChange?: (order: StaffOrderLedgerOrderWithVoid) => void;
  onVoid?: (order: StaffOrderLedgerOrderWithVoid) => void;
}) {
  const customerName = order.customerName ?? 'Walk-in';
  const showsCompletionFacts = order.status !== 'Parked';

  return (
    <li className={`staff-order-card is-${order.status.toLowerCase()}`}>
      <article aria-labelledby={`staff-order-${order.id}`}>
        <header className="staff-order-card-head">
          <div className="staff-order-title-row">
            <h3 id={`staff-order-${order.id}`} tabIndex={-1}>
              <span>Order #{order.dayOrderNumber}</span>
              {' · '}
              {customerName}
            </h3>
            <OrderStatusBadge
              status={order.status}
              removedUnpaid={order.removedUnpaid}
            />
          </div>
          <dl className="staff-order-meta">
            <div>
              <dt>Service</dt>
              <dd>{formatServiceType(order.serviceType)}</dd>
            </div>
            {showsCompletionFacts && (
              <div>
                <dt>Payment</dt>
                <dd>
                  {order.paymentMethod
                    ? formatOrderHistoryPaymentMethod(order.paymentMethod)
                    : 'Not paid'}
                </dd>
              </div>
            )}
            {showsCompletionFacts && (
              <div>
                <dt>Completion</dt>
                <dd>{completionLabel(order.completedAt)}</dd>
              </div>
            )}
            {order.cashierName && (
              <div>
                <dt>Cashier</dt>
                <dd>{order.cashierName}</dd>
              </div>
            )}
            <div>
              <dt>Total</dt>
              <dd className="staff-order-total">
                {formatMoney(order.totalCents)}
              </dd>
            </div>
          </dl>
        </header>

        <PaymentBreakdown order={order} />

        <ul className="staff-order-lines" aria-label="Order lines">
          {order.lines.map((line) => (
            <li key={line.id}>
              <span className="staff-order-quantity">{line.quantity}×</span>
              <span className="staff-order-product">
                {line.productName}
                {line.discountKind !== LineDiscountKind.NONE && (
                  <small>{discountLabel(line.discountKind)}</small>
                )}
                <LinePreferences
                  preferences={line.preferences}
                  note={line.preferenceNote}
                />
              </span>
              <span className="staff-order-size">{line.size}</span>
            </li>
          ))}
        </ul>

        {order.changeOwedCents > 0 && (
          <div
            className={`staff-order-change${
              order.changeSettled || order.status === 'Void'
                ? ' is-given'
                : ' is-owed'
            }`}
          >
            <div>
              <span>
                {changeLabel(order)}
              </span>
              {order.changeSettledAt && (
                <small>Handed over {formatDateTime(order.changeSettledAt)}</small>
              )}
            </div>
            <strong>{formatMoney(order.changeOwedCents)}</strong>
            {!order.changeSettled &&
              order.status === 'Completed' &&
              onSettleChange && (
                <Button busy={isSettling} onClick={() => onSettleChange(order)}>
                  {isSettling ? 'Confirming…' : 'Confirm change handed over'}
                </Button>
              )}
          </div>
        )}

        {order.status === 'Void' && (order.voidedAt || order.voidReason) && (
          <div className="staff-order-void-reason">
            <VoidRecord order={order} />
            {order.voidReason && (
              <p>
                <strong>
                  {order.removedUnpaid ? 'Reason:' : 'Void reason:'}
                </strong>{' '}
                {order.voidReason}
              </p>
            )}
          </div>
        )}

        {order.status === 'Completed' && onVoid && (
          <div className="staff-order-actions">
            {/* The name stays "Void order"; the description ties each button
                to its card so a screen reader's button list can tell them apart. */}
            <Button
              aria-describedby={`staff-order-${order.id}`}
              onClick={() => onVoid(order)}
            >
              Void order
            </Button>
          </div>
        )}
      </article>
    </li>
  );
}

function LoadingState() {
  return (
    <div className="staff-inventory-loading" aria-live="polite">
      <span>Loading order history…</span>
      <div aria-hidden="true" />
      <div aria-hidden="true" />
    </div>
  );
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <div className="staff-inventory-blocking" role="alert">
      <p>Order history could not be loaded. Try again.</p>
      <Button onClick={retry}>Try again</Button>
    </div>
  );
}

export function StaffOrderHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [days, setDays] = useState<BusinessDayList | null>(null);
  const [ledger, setLedger] = useState<StaffOrderLedgerWithVoids | null>(null);
  const [loadedLedgerKey, setLoadedLedgerKey] = useState('');
  const [daysLoading, setDaysLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [daysError, setDaysError] = useState(false);
  const [ledgerError, setLedgerError] = useState(false);
  const [daysAttempt, setDaysAttempt] = useState(0);
  const [ledgerAttempt, setLedgerAttempt] = useState(0);
  const [settlingOrderId, setSettlingOrderId] = useState<string | null>(null);
  const [settlementMessage, setSettlementMessage] = useState<string | null>(null);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const [voidTarget, setVoidTarget] = useState<StaffOrderLedgerOrderWithVoid | null>(
    null,
  );
  const [isVoiding, setIsVoiding] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  // One correcting ID per original order, kept across retries so a void whose
  // response was lost replays instead of failing as "already voided".
  const voidIdsRef = useRef(new Map<string, string>());
  // A void removes the button that opened the window.
  const voidHeadingRef = useRef<HTMLElement | null>(null);
  const paramsKey = searchParams.toString();
  const filters = useMemo(
    () => filtersFromParams(searchParams),
    [paramsKey],
  );
  const requestedDayId = searchParams.get('day') ?? '';
  const selectedDayId = days
    ? days.items.some((day) => day.id === requestedDayId)
      ? requestedDayId
      : defaultBusinessDay(days)
    : '';
  const selectedDay = days?.items.find((day) => day.id === selectedDayId);
  const activeFilters = Boolean(
    filters.status || filters.paymentMethod || filters.search.trim(),
  );

  useEffect(() => {
    document.title = 'Order History · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    let active = true;
    setDaysLoading(true);
    setDaysError(false);
    void listBusinessDays()
      .then((result) => {
        if (!active) return;
        setDays(result);
        const nextDayId =
          result.items.some((day) => day.id === requestedDayId)
            ? requestedDayId
            : defaultBusinessDay(result);
        if (nextDayId !== requestedDayId) {
          const next = new URLSearchParams(searchParams);
          if (nextDayId) next.set('day', nextDayId);
          else next.delete('day');
          setSearchParams(next, { replace: true });
        }
      })
      .catch(() => {
        if (active) setDaysError(true);
      })
      .finally(() => {
        if (active) setDaysLoading(false);
      });
    return () => {
      active = false;
    };
  }, [daysAttempt]);

  const query = ledgerQuery(filters);
  const queryKey = JSON.stringify(query);
  const ledgerRequestKey = `${selectedDayId}:${queryKey}:${ledgerAttempt}`;
  const ledgerIsCurrent =
    ledger !== null && loadedLedgerKey === ledgerRequestKey;
  useEffect(() => {
    if (!selectedDayId) {
      setLedger(null);
      setLoadedLedgerKey('');
      setLedgerLoading(false);
      setLedgerError(false);
      return;
    }

    let active = true;
    setLedger(null);
    setLoadedLedgerKey('');
    setLedgerLoading(true);
    setLedgerError(false);
    void getStaffOrderLedger(selectedDayId, query)
      .then((result) => {
        if (active) {
          setLedger(result);
          setLoadedLedgerKey(ledgerRequestKey);
        }
      })
      .catch(() => {
        if (active) setLedgerError(true);
      })
      .finally(() => {
        if (active) setLedgerLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ledgerRequestKey]);

  function updateParams(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(searchParams);
    Object.entries(changes).forEach(([key, value]) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
    setSearchParams(next, { replace: true });
  }

  function updateSelect(
    key: 'day' | 'status' | 'payment',
    event: ChangeEvent<HTMLSelectElement>,
  ) {
    updateParams({ [key]: event.target.value || undefined });
  }

  function clearFilters() {
    updateParams({ status: undefined, payment: undefined, search: undefined });
  }

  async function confirmChangeHandover(order: StaffOrderLedgerOrderWithVoid) {
    if (settlingOrderId !== null) return;
    setSettlingOrderId(order.id);
    setSettlementMessage(null);
    setSettlementError(null);
    try {
      const settled = await settleOrderChange(order.clientGeneratedId);
      setLedger((current) =>
        current
          ? {
              ...current,
              orders: current.orders.map((candidate) =>
                candidate.id === order.id
                  ? {
                      ...candidate,
                      changeSettled: true,
                      changeSettledAt: settled.changeSettledAt,
                    }
                  : candidate,
              ),
            }
          : current,
      );
      setSettlementMessage(
        `Change handover recorded for order #${order.dayOrderNumber}. The original ${formatMoney(order.changeOwedCents)} owed remains on the order.`,
      );
    } catch (error) {
      setSettlementError(
        error instanceof OrderCaptureApiError
          ? error.message
          : 'Change handover could not be recorded. Try again.',
      );
    } finally {
      setSettlingOrderId(null);
    }
  }

  async function confirmVoid(reason: string) {
    if (voidTarget === null || isVoiding) return;
    const original = voidTarget;
    const voidClientGeneratedId =
      voidIdsRef.current.get(original.id) ?? globalThis.crypto.randomUUID();
    voidIdsRef.current.set(original.id, voidClientGeneratedId);
    setIsVoiding(true);
    setVoidError(null);
    try {
      const correction = await voidOrder(original.clientGeneratedId, {
        clientGeneratedId: voidClientGeneratedId,
        deviceId: getDeviceId(),
        voidReason: reason,
      });
      setLedger((current) =>
        current
          ? {
              ...current,
              orders: current.orders.map((candidate) =>
                candidate.id === original.id
                  ? {
                      ...candidate,
                      status: 'Void',
                      voidReason: correction.voidReason ?? reason,
                      voidedAt: correction.recordedAt,
                      voidedByName: correction.cashierNameSnapshot,
                      changeSettled: true,
                    }
                  : candidate,
              ),
            }
          : current,
      );
      setVoidTarget(null);
      setSettlementError(null);
      setSettlementMessage(
        `Order #${original.dayOrderNumber} marked void. Enter a new order for any correction.`,
      );
    } catch (error) {
      setVoidError(
        error instanceof OrderCaptureApiError
          ? error.message
          : 'The order could not be voided. Try again.',
      );
    } finally {
      setIsVoiding(false);
    }
  }

  const closeVoidDialog = useCallback(() => {
    setVoidError(null);
    setVoidTarget(null);
  }, []);

  // Staff may void only orders from the business day that is open now; the
  // API enforces the same rule, so an earlier day's ledger offers no void.
  const canVoid =
    Boolean(days?.currentOpenBusinessDayId) &&
    selectedDayId === days?.currentOpenBusinessDayId;

  return (
    <main
      id="staff-main"
      className="staff-inventory-workspace staff-inventory-screen pos-page pos-stack staff-order-history"
    >
      <StaffPageHeading
        title="Order History"
        description="Review recorded orders for one business day and follow up change still owed."
      />

      <div className="staff-order-settlement-feedback" aria-live="polite" aria-atomic="true">
        {settlementMessage && (
          <p className="pos-note is-success">{settlementMessage}</p>
        )}
        {settlementError && (
          <p className="pos-note is-danger" role="alert">
            {settlementError}
          </p>
        )}
      </div>

      <section className="staff-order-filters" aria-labelledby="staff-order-filters-title">
        <h2 className="sr-only" id="staff-order-filters-title">
          Find an order
        </h2>
        <div className="staff-order-filter-row">
          <Field label="Business day">
            {(control) => (
              <select
                {...control}
                value={selectedDayId}
                disabled={!days?.items.length}
                onChange={(event) => updateSelect('day', event)}
              >
                {!days?.items.length && (
                  <option value="">No business days</option>
                )}
                {days?.items.map((day) => (
                  <option key={day.id} value={day.id}>
                    {businessDayLabel(day)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Status">
            {(control) => (
              <select
                {...control}
                value={filters.status}
                onChange={(event) => updateSelect('status', event)}
              >
                <option value="">All</option>
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Payment">
            {(control) => (
              <select
                {...control}
                value={filters.paymentMethod}
                aria-describedby="staff-order-payment-help"
                onChange={(event) => updateSelect('payment', event)}
              >
                <option value="">Any payment</option>
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {method}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Customer name">
            {(control) => (
              <input
                {...control}
                type="search"
                autoComplete="off"
                placeholder="Search name or Walk-in"
                value={filters.search}
                onChange={(event) =>
                  updateParams({ search: event.target.value || undefined })
                }
              />
            )}
          </Field>
          <Button disabled={!activeFilters} onClick={clearFilters}>
            Clear filters
          </Button>
        </div>
        <p id="staff-order-payment-help" className="pos-help">
          Payment types are exclusive. Unpaid orders appear only under Any
          payment.
        </p>
      </section>

      <aside
        className="pos-note staff-order-guidance"
        aria-labelledby="staff-order-guidance-title"
        data-testid="correction-guidance"
      >
        <h2 id="staff-order-guidance-title">About corrections</h2>
        <p>
          Corrections are made by voiding the original completed order and
          entering the corrected order again from the order screen. Reviewing
          or filtering history never changes an order. A completed order from
          the business day that is open now can be voided from its card; ask
          an administrator to void an order from an earlier day. Confirming a
          change handover records its time without reducing the original
          amount owed.
        </p>
      </aside>

      {daysError ? (
        <LoadError retry={() => setDaysAttempt((attempt) => attempt + 1)} />
      ) : daysLoading ||
        (selectedDayId &&
          (ledgerLoading || (!ledgerIsCurrent && !ledgerError))) ? (
        <LoadingState />
      ) : ledgerError ? (
        <LoadError retry={() => setLedgerAttempt((attempt) => attempt + 1)} />
      ) : (
        <section className="staff-order-ledger-region" aria-labelledby="staff-order-ledger-title">
          <div className="pos-panel-head">
            <h2 id="staff-order-ledger-title">
              Orders{selectedDay && `, ${businessDayLabel(selectedDay)}`}
            </h2>
            {ledgerIsCurrent && (
              <span
                className="pos-help"
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                {ledger.orders.length}{' '}
                {ledger.orders.length === 1 ? 'order' : 'orders'}
              </span>
            )}
          </div>
          {ledgerIsCurrent && ledger.orders.length > 0 ? (
            <ol className="staff-order-ledger">
              {ledger.orders.map((order) => (
                <StaffOrderCard
                  key={order.id}
                  order={order}
                  isSettling={settlingOrderId === order.id}
                  onSettleChange={(selectedOrder) => {
                    void confirmChangeHandover(selectedOrder);
                  }}
                  onVoid={
                    canVoid
                      ? (selectedOrder) => {
                          setVoidError(null);
                          voidHeadingRef.current = document.getElementById(
                            `staff-order-${selectedOrder.id}`,
                          );
                          setVoidTarget(selectedOrder);
                        }
                      : undefined
                  }
                />
              ))}
            </ol>
          ) : (
            <div className="pos-empty" role="status">
              <h3>No orders to show</h3>
              <p>
                {!days?.items.length
                  ? 'No business day has been opened yet.'
                  : activeFilters
                    ? 'No orders match the selected day and current filters.'
                    : 'There are no recorded orders for this business day.'}
              </p>
              {activeFilters && (
                <Button onClick={clearFilters}>Clear filters</Button>
              )}
            </div>
          )}
        </section>
      )}

      {voidTarget && (
        <VoidOrderDialog
          order={voidTarget}
          isSaving={isVoiding}
          serverError={voidError}
          fallbackFocusRef={voidHeadingRef}
          note="Only orders from the business day that is open now can be voided here."
          onClose={closeVoidDialog}
          onConfirm={confirmVoid}
        />
      )}
    </main>
  );
}
