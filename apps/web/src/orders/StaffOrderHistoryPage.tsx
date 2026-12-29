import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { useLocation } from 'react-router-dom';
import {
  LineDiscountKind,
  type BusinessDayList,
  type BusinessDayListItem,
  type OrderHistoryPaymentMethod,
  type OrderHistoryStatus,
  type StaffOrderLedgerOrderWithVoid,
  type StaffOrderLedgerQuery,
  type StaffOrderLedgerWithVoids,
  type VoidedOrder,
} from '@coffee-shop/shared';
import {
  formatLinePreferences,
  formatOrderHistoryPaymentMethod,
  formatServiceType,
} from '../reporting/orderHistoryFormat';
import { MoneyValue } from '../reporting/MoneyValue';
import { OrderStatusBadge } from '../pages/OrderStatusBadge';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { formatDate, formatDay, formatDateTime, formatMoney } from '../ui/format';
import { useAddress } from '../ui/useAddress';
import {
  getStaffOrderLedger,
  gotNoAnswer,
  listBusinessDays,
  settleOrderChange,
} from './api';
import { VoidOrderDialog } from './VoidOrderDialog';
import { CashBack, VoidRecord, voidedChangeLabel } from './VoidRecord';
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
  if (order.status === 'Void') return voidedChangeLabel(order.cashBack);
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

/** What the customer gets back, in view right after the void. */
function HandBack({ order }: { order: StaffOrderLedgerOrderWithVoid }) {
  if (!order.cashBack) return null;
  const onlineCents = order.onlinePortionCents ?? 0;
  return (
    <div className="pos-note is-warning staff-order-hand-back">
      <CashBack order={order} />
      {onlineCents > 0 && (
        <p>
          Return the online payment of {formatMoney(onlineCents)} separately.
        </p>
      )}
    </div>
  );
}

export function StaffOrderCard({
  order,
  isJustVoided = false,
  isSettling = false,
  onSettleChange,
  onVoid,
}: {
  order: StaffOrderLedgerOrderWithVoid;
  /** This page sent the void, so the amount goes to the top of the card. */
  isJustVoided?: boolean;
  isSettling?: boolean;
  onSettleChange?: (order: StaffOrderLedgerOrderWithVoid) => void;
  onVoid?: (order: StaffOrderLedgerOrderWithVoid) => void;
}) {
  const customerName = order.customerName ?? 'Walk-in';
  // A void settles the change too, before anybody hands it over.
  const wasHandedOver =
    order.status !== 'Void' || order.cashBack?.owedChangeCents === 0;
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

        {isJustVoided && <HandBack order={order} />}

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
              {order.changeSettledAt && wasHandedOver && (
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
            {!isJustVoided && <CashBack order={order} />}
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
  const [searchParams, updateParams] = useAddress();
  const location = useLocation();
  // The address arrives a moment after a key is pressed. Until it does, the box
  // shows this text, or a fast typist would lose letters.
  const [typedSearch, setTypedSearch] = useState<string | null>(null);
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
  /** Voids without an answer. The person can look at another day then. */
  const [voidsInDoubt, setVoidsInDoubt] = useState<
    { dayId: string; orderId: string; order: string; text: string }[]
  >([]);
  const [voidTarget, setVoidTarget] = useState<StaffOrderLedgerOrderWithVoid | null>(
    null,
  );
  /** Orders that this page sent a void for, also when it got no answer. */
  const [voidedHere, setVoidedHere] = useState<string[]>([]);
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
    // Only when an address arrives, or a letter that was typed and deleted would
    // come back. The function form, because a newer letter can come before this.
    setTypedSearch((typed) => (typed === filters.search ? null : typed));
  }, [location]);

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
          updateParams({ day: nextDayId });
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

  function updateSelect(
    key: 'day' | 'status' | 'payment',
    event: ChangeEvent<HTMLSelectElement>,
  ) {
    updateParams({ [key]: event.target.value || undefined });
  }

  function clearFilters() {
    setTypedSearch(null);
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
        gotNoAnswer(error) || !(error instanceof Error)
          ? 'We could not confirm that the change was recorded. Tap Confirm change handed over again: it will not be recorded twice.'
          : error.message,
      );
    } finally {
      setSettlingOrderId(null);
    }
  }

  function endDoubt(orderId: string) {
    setVoidsInDoubt((current) =>
      current.filter((inDoubt) => inDoubt.orderId !== orderId),
    );
  }

  function showVoided(correction: VoidedOrder, message: string) {
    if (voidTarget === null) return;
    const original = voidTarget;
    setVoidedHere((current) => [...current, original.id]);
    setLedger((current) =>
      current
        ? {
            ...current,
            orders: current.orders.map((candidate) =>
              candidate.id === original.id
                ? {
                    ...candidate,
                    status: 'Void',
                    voidReason: correction.voidReason,
                    voidedAt: correction.recordedAt,
                    voidedByName: correction.cashierNameSnapshot,
                    cashBack: correction.cashBack,
                    tipReturnedCents:
                      correction.cashBack?.cashTipCents ?? null,
                    changeSettled: true,
                  }
                : candidate,
            ),
          }
        : current,
    );
    setVoidTarget(null);
    setSettlementError(null);
    endDoubt(original.id);
    setSettlementMessage(message);
  }

  function closeVoidDialog(notice?: string) {
    setVoidTarget(null);
    if (voidTarget === null || !selectedDay) return;
    if (!notice) {
      if (!voidsInDoubt.some(({ orderId }) => orderId === voidTarget.id)) return;
      // The void was refused now. Another till can be the reason, so read again.
      endDoubt(voidTarget.id);
      setLedgerAttempt((current) => current + 1);
      return;
    }
    setVoidedHere((current) => [...current, voidTarget.id]);
    setSettlementMessage(null);
    setSettlementError(null);
    setVoidsInDoubt((current) => [
      ...current.filter(({ orderId }) => orderId !== voidTarget.id),
      {
        dayId: selectedDay.id,
        orderId: voidTarget.id,
        order: `Order #${voidTarget.dayOrderNumber} of ${formatDay(selectedDay.businessDate)}`,
        text: notice,
      },
    ]);
    setLedgerAttempt((current) => current + 1);
  }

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
        {voidsInDoubt.map(({ dayId, orderId, order, text }) => (
          <div className="pos-note is-danger pos-stack" role="alert" key={orderId}>
            <p>
              {dayId === selectedDayId
                ? `${text} Then tap Dismiss.`
                : `${order} may already be void. Choose that business day to check it.`}
            </p>
            <div>
              <Button aria-label={`Dismiss: ${order}`} onClick={() => endDoubt(orderId)}>
                Dismiss
              </Button>
            </div>
          </div>
        ))}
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
                value={typedSearch ?? filters.search}
                onChange={(event) => {
                  setTypedSearch(event.target.value);
                  updateParams({ search: event.target.value });
                }}
                onBlur={() => setTypedSearch(null)}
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
                  isJustVoided={voidedHere.includes(order.id)}
                  isSettling={settlingOrderId === order.id}
                  onSettleChange={(selectedOrder) => {
                    void confirmChangeHandover(selectedOrder);
                  }}
                  onVoid={
                    canVoid
                      ? (selectedOrder) => {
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

      {voidTarget && selectedDay && (
        <VoidOrderDialog
          order={voidTarget}
          orderDate={selectedDay.businessDate}
          fallbackFocusRef={voidHeadingRef}
          note="Only orders from the business day that is open now can be voided here."
          whereToCheck="Check its card below."
          onClose={closeVoidDialog}
          onVoided={showVoided}
        />
      )}
    </main>
  );
}
